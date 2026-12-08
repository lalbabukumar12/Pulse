import assert from "node:assert/strict";
import { AddressInfo } from "node:net";
import test from "node:test";
import { createFakeClock } from "./clock.js";
import { createAppServer } from "./server.js";
import { createStore } from "./store.js";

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
  const clock = createFakeClock(Date.UTC(2026, 11, 8, 6, 30, 0));
  const { server } = createAppServer({ clock });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  t.after(() => new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  }));

  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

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
