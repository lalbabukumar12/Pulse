import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import test, { TestContext } from "node:test";
import { createFakeClock } from "./clock.js";
import { createAppServer } from "./server.js";
import { CallResponse } from "./calls.js";

async function startTestServer(t: TestContext, initialMs = Date.UTC(2026, 0, 1)) {
  const clock = createFakeClock(initialMs);
  const { server, store } = createAppServer({ clock });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  t.after(
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      }),
  );

  const { port } = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${port}`, clock, store };
}

async function loginPhone(baseUrl: string, phone: string): Promise<string> {
  const otpRes = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone }),
  });
  assert.equal(otpRes.status, 200);
  const { dev_code } = (await otpRes.json()) as { dev_code: string };

  const verifyRes = await fetch(`${baseUrl}/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone, code: dev_code }),
  });
  assert.equal(verifyRes.status, 200);
  const { token } = (await verifyRes.json()) as { token: string };
  return token;
}

test("rejects call start when balance is 0 and enforces auth & ownership", async (t) => {
  const { baseUrl, clock, store } = await startTestServer(t);

  // Unauthenticated request rejected
  const unauth = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(unauth.status, 401);

  const token1 = await loginPhone(baseUrl, "+910000000001");

  // Balance is 0 -> reject start
  const zeroStart = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token1}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(zeroStart.status, 402);

  // Top up user 1 and start a call
  await fetch(`${baseUrl}/wallet/topups`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token1}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ amount: 5 }),
  });

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token1}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(startRes.status, 201);
  const call = (await startRes.json()) as CallResponse;

  // Add second user and verify ownership isolation
  store.users.set("user_caller_2", {
    id: "user_caller_2",
    phone: "+910000000002",
    role: "caller",
    createdAtMs: clock.nowMs(),
  });
  store.wallets.set("user_caller_2", {
    userId: "user_caller_2",
    balanceRupees: 10,
    updatedAtMs: clock.nowMs(),
  });
  const token2 = await loginPhone(baseUrl, "+910000000002");

  for (const [method, path] of [
    ["GET", `/calls/${call.id}`],
    ["POST", `/calls/${call.id}/heartbeat`],
    ["POST", `/calls/${call.id}/end`],
  ] as const) {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token2}` },
    });
    assert.equal(res.status, 403);
  }
});

test("bills 1 rupee per started minute, idempotent start, and hangup", async (t) => {
  const { baseUrl, clock } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await fetch(`${baseUrl}/wallet/topups`, {
    method: "POST",
    headers,
    body: JSON.stringify({ amount: 5 }),
  });

  // Start debits 1 immediately
  const res1 = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(res1.status, 201);
  const c1 = (await res1.json()) as CallResponse;
  assert.equal(c1.status, "active");
  assert.equal(c1.end_reason, null);
  assert.equal(c1.elapsed_seconds, 0);
  assert.equal(c1.balance, 4);
  assert.equal(c1.billed_minutes, 1);

  // Starting again while active returns existing call without extra charge
  const resDup = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(resDup.status, 200);
  const cDup = (await resDup.json()) as CallResponse;
  assert.equal(cDup.id, c1.id);
  assert.equal(cDup.balance, 4);
  assert.equal(cDup.billed_minutes, 1);

  // Heartbeat at 30s keeps call alive
  clock.advanceBy(30_000);
  const hb1 = await fetch(`${baseUrl}/calls/${c1.id}/heartbeat`, {
    method: "POST",
    headers,
  });
  assert.equal(hb1.status, 200);
  assert.deepEqual(await hb1.json(), {
    id: c1.id,
    status: "active",
    end_reason: null,
    elapsed_seconds: 30,
    balance: 4,
    billed_minutes: 1,
  });

  // At 60s, still costs 1 rupee total
  clock.advanceBy(30_000);
  const at60 = await fetch(`${baseUrl}/calls/${c1.id}`, { headers });
  assert.equal(at60.status, 200);
  assert.deepEqual(await at60.json(), {
    id: c1.id,
    status: "active",
    end_reason: null,
    elapsed_seconds: 60,
    balance: 4,
    billed_minutes: 1,
  });

  // At 61s, second minute begins -> costs 2 rupees total
  clock.advanceBy(1_000);
  const hb2 = await fetch(`${baseUrl}/calls/${c1.id}/heartbeat`, {
    method: "POST",
    headers,
  });
  assert.equal(hb2.status, 200);
  assert.deepEqual(await hb2.json(), {
    id: c1.id,
    status: "active",
    end_reason: null,
    elapsed_seconds: 61,
    balance: 3,
    billed_minutes: 2,
  });

  // Hangup at 70s, and repeating end does not change state or charge
  clock.advanceBy(9_000);
  const end1 = await fetch(`${baseUrl}/calls/${c1.id}/end`, {
    method: "POST",
    headers,
  });
  assert.equal(end1.status, 200);
  const endedBody = (await end1.json()) as CallResponse;
  assert.deepEqual(endedBody, {
    id: c1.id,
    status: "ended",
    end_reason: "hangup",
    elapsed_seconds: 70,
    balance: 3,
    billed_minutes: 2,
  });

  clock.advanceBy(120_000);
  const end2 = await fetch(`${baseUrl}/calls/${c1.id}/end`, {
    method: "POST",
    headers,
  });
  assert.equal(end2.status, 200);
  assert.deepEqual(await end2.json(), endedBody);
});

test("ends call at paidUntil with insufficient_balance when wallet hits 0", async (t) => {
  const { baseUrl, clock } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await fetch(`${baseUrl}/wallet/topups`, {
    method: "POST",
    headers,
    body: JSON.stringify({ amount: 1 }),
  });

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  const c1 = (await startRes.json()) as CallResponse;
  assert.equal(c1.balance, 0);
  assert.equal(c1.billed_minutes, 1);

  // Heartbeat at 30s succeeds because minute 1 is paid until 60s
  clock.advanceBy(30_000);
  const hb = await fetch(`${baseUrl}/calls/${c1.id}/heartbeat`, {
    method: "POST",
    headers,
  });
  assert.equal(((await hb.json()) as CallResponse).status, "active");

  // At 65s, settles and ends cleanly at paidUntil (60s)
  clock.advanceBy(35_000);
  const getRes = await fetch(`${baseUrl}/calls/${c1.id}`, { headers });
  assert.deepEqual(await getRes.json(), {
    id: c1.id,
    status: "ended",
    end_reason: "insufficient_balance",
    elapsed_seconds: 60,
    balance: 0,
    billed_minutes: 1,
  });
});

test("GET settles without updating lastHeartbeat and ends with heartbeat_timeout after 45s", async (t) => {
  const { baseUrl, clock } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await fetch(`${baseUrl}/wallet/topups`, {
    method: "POST",
    headers,
    body: JSON.stringify({ amount: 5 }),
  });

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  const c1 = (await startRes.json()) as CallResponse;

  // GET at 40s does not refresh lastHeartbeat
  clock.advanceBy(40_000);
  const at40 = (await (
    await fetch(`${baseUrl}/calls/${c1.id}`, { headers })
  ).json()) as CallResponse;
  assert.equal(at40.status, "active");
  assert.equal(at40.elapsed_seconds, 40);

  // At 46s (> 45s since start), heartbeat settles first and ends at 45s
  clock.advanceBy(6_000);
  const lateHb = (await (
    await fetch(`${baseUrl}/calls/${c1.id}/heartbeat`, {
      method: "POST",
      headers,
    })
  ).json()) as CallResponse;
  assert.deepEqual(lateHb, {
    id: c1.id,
    status: "ended",
    end_reason: "heartbeat_timeout",
    elapsed_seconds: 45,
    balance: 4,
    billed_minutes: 1,
  });
});

test("server 1-second timer settles active calls automatically", async (t) => {
  const { baseUrl, clock, store } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await fetch(`${baseUrl}/wallet/topups`, {
    method: "POST",
    headers,
    body: JSON.stringify({ amount: 5 }),
  });

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  const c1 = (await startRes.json()) as CallResponse;

  // Advance clock past 45s heartbeat timeout without making any request
  clock.advanceBy(46_000);
  await new Promise((resolve) => setTimeout(resolve, 1150));

  const storedCall = store.calls.get(c1.id);
  assert.ok(storedCall);
  assert.equal(storedCall.status, "ended");
  assert.equal(storedCall.endReason, "heartbeat_timeout");
});
