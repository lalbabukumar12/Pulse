import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import test, { TestContext } from "node:test";
import { OTP_TTL_MS } from "./auth.js";
import { createFakeClock } from "./clock.js";
import { createAppServer } from "./server.js";
import { createStore } from "./store.js";

async function startTestServer(t: TestContext, initialMs?: number) {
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

test("store seeds caller +910000000001 with balance 0 and listener Asha", () => {
  const clock = createFakeClock(1_700_000_000_000);
  const store = createStore(clock);

  const caller = store.findUserByPhone("+910000000001");
  assert.ok(caller);
  assert.equal(caller.role, "caller");
  assert.equal(caller.createdAtMs, 1_700_000_000_000);

  const wallet = store.wallets.get(caller.id);
  assert.ok(wallet);
  assert.equal(wallet.balanceRupees, 0);
  assert.equal(Number.isInteger(wallet.balanceRupees), true);

  const listeners = Array.from(store.listeners.values());
  const asha = listeners.find((l) => l.name === "Asha");
  assert.ok(asha);
  assert.equal(asha.online, true);
  assert.equal(Number.isInteger(asha.ratePerMinuteRupees), true);

  assert.equal(store.otps.size, 0);
  assert.equal(store.sessions.size, 0);
  assert.equal(store.calls.size, 0);
});

test("GET /health returns ok and uses injectable clock", async (t) => {
  const { baseUrl, clock } = await startTestServer(
    t,
    Date.UTC(2026, 11, 8, 6, 30, 0),
  );

  const res1 = await fetch(`${baseUrl}/health`);
  assert.equal(res1.status, 200);
  assert.deepEqual(await res1.json(), {
    ok: true,
    service: "pulse-backend",
    timestamp: "2026-12-08T06:30:00.000Z",
  });

  clock.advanceBy(5_000);
  const res2 = await fetch(`${baseUrl}/health`);
  assert.equal(res2.status, 200);
  assert.deepEqual(await res2.json(), {
    ok: true,
    service: "pulse-backend",
    timestamp: "2026-12-08T06:30:05.000Z",
  });

  const notFound = await fetch(`${baseUrl}/unknown`);
  assert.equal(notFound.status, 404);
  assert.deepEqual(await notFound.json(), { error: "Not found" });
});

test("OTP request rejects unknown phone and returns 6-digit dev_code", async (t) => {
  const { baseUrl } = await startTestServer(t);

  const unknown = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+919999999999" }),
  });
  assert.equal(unknown.status, 404);
  const unknownBody = (await unknown.json()) as { error: string };
  assert.ok(unknownBody.error);

  const ok = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001" }),
  });
  assert.equal(ok.status, 200);
  const okBody = (await ok.json()) as { dev_code: string };
  assert.match(okBody.dev_code, /^\d{6}$/);
});

test("OTP verify is single-use, expires after 2 minutes, and locks after 5 wrong attempts", async (t) => {
  const { baseUrl, clock } = await startTestServer(t);

  // 1. Single-use verify
  const req1 = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001" }),
  });
  const { dev_code: code1 } = (await req1.json()) as { dev_code: string };

  const ver1 = await fetch(`${baseUrl}/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001", code: code1 }),
  });
  assert.equal(ver1.status, 200);
  const { token } = (await ver1.json()) as { token: string };
  assert.ok(token.length >= 32);

  const reuse = await fetch(`${baseUrl}/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001", code: code1 }),
  });
  assert.equal(reuse.status, 401);

  // 2. Expiry after 2 minutes
  const req2 = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001" }),
  });
  const { dev_code: code2 } = (await req2.json()) as { dev_code: string };
  clock.advanceBy(OTP_TTL_MS);

  const expired = await fetch(`${baseUrl}/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001", code: code2 }),
  });
  assert.equal(expired.status, 401);

  // 3. Max 5 attempts
  const req3 = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001" }),
  });
  const { dev_code: code3 } = (await req3.json()) as { dev_code: string };
  const wrongCode = code3 === "000000" ? "000001" : "000000";

  for (let i = 0; i < 5; i++) {
    const attempt = await fetch(`${baseUrl}/auth/otp/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ phone: "+910000000001", code: wrongCode }),
    });
    assert.equal(attempt.status, 401);
  }

  const afterMax = await fetch(`${baseUrl}/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001", code: code3 }),
  });
  assert.equal(afterMax.status, 401);
});

test("wallet endpoints require Bearer auth, validate topups, and survive invalid JSON", async (t) => {
  const { baseUrl } = await startTestServer(t);

  // Unauthorized checks
  const noAuth = await fetch(`${baseUrl}/wallet`);
  assert.equal(noAuth.status, 401);

  const badAuth = await fetch(`${baseUrl}/wallet`, {
    headers: { Authorization: "Bearer invalid-token" },
  });
  assert.equal(badAuth.status, 401);

  // Invalid JSON does not crash server
  const invalidJson = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: "{not-valid-json",
  });
  assert.equal(invalidJson.status, 400);
  assert.deepEqual(await invalidJson.json(), { error: "Invalid JSON body" });

  // Authenticate
  const otpRes = await fetch(`${baseUrl}/auth/otp/request`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001" }),
  });
  const { dev_code } = (await otpRes.json()) as { dev_code: string };
  const verifyRes = await fetch(`${baseUrl}/auth/otp/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ phone: "+910000000001", code: dev_code }),
  });
  const { token } = (await verifyRes.json()) as { token: string };
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  // Initial balance is 0
  const bal1 = await fetch(`${baseUrl}/wallet`, { headers: authHeaders });
  assert.equal(bal1.status, 200);
  assert.deepEqual(await bal1.json(), { balance: 0 });

  // Invalid topup amounts
  for (const badAmount of ["5", 5.5, 0, -10, 1001, null]) {
    const badTopup = await fetch(`${baseUrl}/wallet/topups`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({ amount: badAmount }),
    });
    assert.equal(badTopup.status, 400);
  }

  // Valid topup
  const topup = await fetch(`${baseUrl}/wallet/topups`, {
    method: "POST",
    headers: authHeaders,
    body: JSON.stringify({ amount: 5 }),
  });
  assert.equal(topup.status, 200);
  assert.deepEqual(await topup.json(), { balance: 5 });

  // Balance reflects topup
  const bal2 = await fetch(`${baseUrl}/wallet`, { headers: authHeaders });
  assert.equal(bal2.status, 200);
  assert.deepEqual(await bal2.json(), { balance: 5 });
});
