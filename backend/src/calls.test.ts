import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import test, { TestContext } from "node:test";
import { CallResponse, settleAllActiveCalls } from "./calls.js";
import { createFakeClock } from "./clock.js";
import { createAppServer } from "./server.js";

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

async function topUp(
  baseUrl: string,
  token: string,
  amount: number,
): Promise<number> {
  const res = await fetch(`${baseUrl}/wallet/topups`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ amount }),
  });
  assert.equal(res.status, 200);
  const { balance } = (await res.json()) as { balance: number };
  return balance;
}

test("1. two heartbeats in the same minute result in only one charge", async (t) => {
  const { baseUrl, clock } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await topUp(baseUrl, token, 5);

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(startRes.status, 201);
  const started = (await startRes.json()) as CallResponse;
  assert.equal(started.balance, 4);
  assert.equal(started.billed_minutes, 1);

  clock.advanceBy(20_000);
  const hb1Res = await fetch(`${baseUrl}/calls/${started.id}/heartbeat`, {
    method: "POST",
    headers,
  });
  assert.equal(hb1Res.status, 200);
  const hb1 = (await hb1Res.json()) as CallResponse;
  assert.equal(hb1.balance, 4);
  assert.equal(hb1.billed_minutes, 1);
  assert.equal(hb1.elapsed_seconds, 20);

  clock.advanceBy(20_000);
  const hb2Res = await fetch(`${baseUrl}/calls/${started.id}/heartbeat`, {
    method: "POST",
    headers,
  });
  assert.equal(hb2Res.status, 200);
  const hb2 = (await hb2Res.json()) as CallResponse;
  assert.equal(hb2.balance, 4);
  assert.equal(hb2.billed_minutes, 1);
  assert.equal(hb2.elapsed_seconds, 40);
});

test("2. balance of 2 auto-ends at 120s with insufficient_balance and no extra debit on later heartbeat or end", async (t) => {
  const { baseUrl, clock, store } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await topUp(baseUrl, token, 2);

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(startRes.status, 201);
  const c1 = (await startRes.json()) as CallResponse;
  assert.equal(c1.balance, 1);
  assert.equal(c1.billed_minutes, 1);

  // Keep heartbeats active through 30s, 60s, and 90s
  for (const expected of [
    { advance: 30_000, elapsed: 30, balance: 1, billed: 1 },
    { advance: 30_000, elapsed: 60, balance: 1, billed: 1 },
    { advance: 30_000, elapsed: 90, balance: 0, billed: 2 },
  ]) {
    clock.advanceBy(expected.advance);
    const hbRes = await fetch(`${baseUrl}/calls/${c1.id}/heartbeat`, {
      method: "POST",
      headers,
    });
    assert.equal(hbRes.status, 200);
    const hb = (await hbRes.json()) as CallResponse;
    assert.equal(hb.status, "active");
    assert.equal(hb.elapsed_seconds, expected.elapsed);
    assert.equal(hb.balance, expected.balance);
    assert.equal(hb.billed_minutes, expected.billed);
  }

  // At 120s, server timer settlement auto-ends the call at 120s
  clock.advanceBy(30_000);
  settleAllActiveCalls(store, clock);

  const getRes = await fetch(`${baseUrl}/calls/${c1.id}`, { headers });
  assert.equal(getRes.status, 200);
  const expectedEnded: CallResponse = {
    id: c1.id,
    status: "ended",
    end_reason: "insufficient_balance",
    elapsed_seconds: 120,
    balance: 0,
    billed_minutes: 2,
  };
  assert.deepEqual(await getRes.json(), expectedEnded);

  // Even if topped up later, late heartbeat or end causes no extra debit
  await topUp(baseUrl, token, 5);
  clock.advanceBy(15_000);
  const lateHb = await fetch(`${baseUrl}/calls/${c1.id}/heartbeat`, {
    method: "POST",
    headers,
  });
  assert.equal(lateHb.status, 200);
  assert.deepEqual(await lateHb.json(), {
    ...expectedEnded,
    balance: 5,
  });

  clock.advanceBy(15_000);
  const lateEnd = await fetch(`${baseUrl}/calls/${c1.id}/end`, {
    method: "POST",
    headers,
  });
  assert.equal(lateEnd.status, 200);
  assert.deepEqual(await lateEnd.json(), {
    ...expectedEnded,
    balance: 5,
  });
});

test("3. 60s bills 1 and 61s bills 2 with heartbeats every 15s", async (t) => {
  const { baseUrl, clock } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await topUp(baseUrl, token, 5);

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(startRes.status, 201);
  const c1 = (await startRes.json()) as CallResponse;
  assert.equal(c1.balance, 4);
  assert.equal(c1.billed_minutes, 1);

  for (const elapsed of [15, 30, 45, 60]) {
    clock.advanceBy(15_000);
    const hbRes = await fetch(`${baseUrl}/calls/${c1.id}/heartbeat`, {
      method: "POST",
      headers,
    });
    assert.equal(hbRes.status, 200);
    const hb = (await hbRes.json()) as CallResponse;
    assert.equal(hb.status, "active");
    assert.equal(hb.elapsed_seconds, elapsed);
    assert.equal(hb.billed_minutes, 1);
    assert.equal(hb.balance, 4);
  }

  // At 61s, second minute begins and bills a second rupee
  clock.advanceBy(1_000);
  const at61Res = await fetch(`${baseUrl}/calls/${c1.id}`, { headers });
  assert.equal(at61Res.status, 200);
  assert.deepEqual(await at61Res.json(), {
    id: c1.id,
    status: "active",
    end_reason: null,
    elapsed_seconds: 61,
    balance: 3,
    billed_minutes: 2,
  });
});

test("4. starting twice creates one call and one charge", async (t) => {
  const { baseUrl, store } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await topUp(baseUrl, token, 5);

  const firstRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(firstRes.status, 201);
  const first = (await firstRes.json()) as CallResponse;

  const secondRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(secondRes.status, 200);
  const second = (await secondRes.json()) as CallResponse;

  assert.equal(store.calls.size, 1);
  assert.equal(second.id, first.id);
  assert.equal(second.balance, 4);
  assert.equal(second.billed_minutes, 1);
});

test("5. with no heartbeat, call ends with heartbeat_timeout and is not billed past 45s cutoff", async (t) => {
  const { baseUrl, clock, store } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");
  const headers = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  await topUp(baseUrl, token, 5);

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers,
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(startRes.status, 201);
  const c1 = (await startRes.json()) as CallResponse;

  // Advance well past 1 minute without any heartbeat
  clock.advanceBy(120_000);
  settleAllActiveCalls(store, clock);

  const getRes = await fetch(`${baseUrl}/calls/${c1.id}`, { headers });
  assert.equal(getRes.status, 200);
  assert.deepEqual(await getRes.json(), {
    id: c1.id,
    status: "ended",
    end_reason: "heartbeat_timeout",
    elapsed_seconds: 45,
    balance: 4,
    billed_minutes: 1,
  });
});

test("6. starting with balance 0 is rejected", async (t) => {
  const { baseUrl, store } = await startTestServer(t);
  const token = await loginPhone(baseUrl, "+910000000001");

  const startRes = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(startRes.status, 402);
  const errBody = (await startRes.json()) as { error: string };
  assert.ok(errBody.error);
  assert.equal(store.calls.size, 0);

  const walletRes = await fetch(`${baseUrl}/wallet`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.deepEqual(await walletRes.json(), { balance: 0 });
});

test("enforces auth, call ownership, and repeatable hangup", async (t) => {
  const { baseUrl, clock, store } = await startTestServer(t);

  const unauth = await fetch(`${baseUrl}/calls`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ listener_id: "listener_asha" }),
  });
  assert.equal(unauth.status, 401);

  const token1 = await loginPhone(baseUrl, "+910000000001");
  await topUp(baseUrl, token1, 5);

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

  // Second user cannot read, heartbeat, or end first user's call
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

  // Hangup is repeatable and preserves ended state
  clock.advanceBy(25_000);
  const end1 = await fetch(`${baseUrl}/calls/${call.id}/end`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token1}` },
  });
  assert.equal(end1.status, 200);
  const endedBody = (await end1.json()) as CallResponse;
  assert.deepEqual(endedBody, {
    id: call.id,
    status: "ended",
    end_reason: "hangup",
    elapsed_seconds: 25,
    balance: 4,
    billed_minutes: 1,
  });

  clock.advanceBy(60_000);
  const end2 = await fetch(`${baseUrl}/calls/${call.id}/end`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token1}` },
  });
  assert.equal(end2.status, 200);
  assert.deepEqual(await end2.json(), endedBody);
});
