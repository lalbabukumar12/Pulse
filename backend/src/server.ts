import http from "node:http";
import { requireAuth, requestOtp, verifyOtp } from "./auth.js";
import {
  endCall,
  getCall,
  heartbeatCall,
  settleAllActiveCalls,
  startCall,
} from "./calls.js";
import { Clock, systemClock } from "./clock.js";
import { HttpError, readJsonObject, sendError, sendJson } from "./http.js";
import { createStore, Store } from "./store.js";
import { getWalletBalance, topupWallet } from "./wallet.js";

export interface AppContext {
  clock: Clock;
  store: Store;
  server: http.Server;
}

const CALL_ITEM_RE = /^\/calls\/([^/]+)$/;
const CALL_HEARTBEAT_RE = /^\/calls\/([^/]+)\/heartbeat$/;
const CALL_END_RE = /^\/calls\/([^/]+)\/end$/;

async function handleRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  store: Store,
  clock: Clock,
): Promise<void> {
  const method = req.method ?? "GET";
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname;

  if (method === "GET" && path === "/health") {
    sendJson(res, 200, {
      ok: true,
      service: "pulse-backend",
      timestamp: clock.now().toISOString(),
    });
    return;
  }

  if (method === "POST" && path === "/auth/otp/request") {
    const body = await readJsonObject(req);
    sendJson(res, 200, requestOtp(store, clock, body));
    return;
  }

  if (method === "POST" && path === "/auth/otp/verify") {
    const body = await readJsonObject(req);
    sendJson(res, 200, verifyOtp(store, clock, body));
    return;
  }

  if (method === "GET" && path === "/wallet") {
    const user = requireAuth(req, store, clock);
    sendJson(res, 200, getWalletBalance(store, user.id));
    return;
  }

  if (method === "POST" && path === "/wallet/topups") {
    const user = requireAuth(req, store, clock);
    const body = await readJsonObject(req);
    sendJson(res, 200, topupWallet(store, clock, user.id, body));
    return;
  }

  if (method === "POST" && path === "/calls") {
    const user = requireAuth(req, store, clock);
    const body = await readJsonObject(req);
    const result = startCall(store, clock, user.id, body);
    sendJson(res, result.created ? 201 : 200, result.call);
    return;
  }

  const callItemMatch = CALL_ITEM_RE.exec(path);
  if (method === "GET" && callItemMatch) {
    const user = requireAuth(req, store, clock);
    const callId = decodeURIComponent(callItemMatch[1]);
    sendJson(res, 200, getCall(store, clock, user.id, callId));
    return;
  }

  const heartbeatMatch = CALL_HEARTBEAT_RE.exec(path);
  if (method === "POST" && heartbeatMatch) {
    const user = requireAuth(req, store, clock);
    const callId = decodeURIComponent(heartbeatMatch[1]);
    sendJson(res, 200, heartbeatCall(store, clock, user.id, callId));
    return;
  }

  const endMatch = CALL_END_RE.exec(path);
  if (method === "POST" && endMatch) {
    const user = requireAuth(req, store, clock);
    const callId = decodeURIComponent(endMatch[1]);
    sendJson(res, 200, endCall(store, clock, user.id, callId));
    return;
  }

  sendError(res, 404, "Not found");
}

export function createAppServer(options?: {
  clock?: Clock;
  store?: Store;
}): AppContext {
  const clock = options?.clock ?? systemClock;
  const store = options?.store ?? createStore(clock);

  const server = http.createServer((req, res) => {
    void handleRequest(req, res, store, clock).catch((err: unknown) => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (err instanceof HttpError) {
        sendError(res, err.statusCode, err.message);
        return;
      }
      console.error("Unhandled request error:", err);
      sendError(res, 500, "Internal server error");
    });
  });

  const settleTimer = setInterval(() => {
    settleAllActiveCalls(store, clock);
  }, 1000);
  settleTimer.unref();

  server.on("close", () => {
    clearInterval(settleTimer);
  });

  return { clock, store, server };
}
