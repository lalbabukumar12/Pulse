import http from "node:http";
import { Clock, systemClock } from "./clock.js";
import { createStore, Store } from "./store.js";

export interface AppContext {
  clock: Clock;
  store: Store;
  server: http.Server;
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  body: unknown,
): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(payload),
  });
  res.end(payload);
}

export function createAppServer(options?: {
  clock?: Clock;
  store?: Store;
}): AppContext {
  const clock = options?.clock ?? systemClock;
  const store = options?.store ?? createStore(clock);

  const server = http.createServer((req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://localhost");

    if (method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        service: "pulse-backend",
        timestamp: clock.now().toISOString(),
      });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });

  return { clock, store, server };
}
