import crypto from "node:crypto";
import { Clock } from "./clock.js";
import { HttpError } from "./http.js";
import { Store } from "./store.js";
import { Call, CallEndReason, CallStatus } from "./types.js";

export const MINUTE_MS = 60_000;
export const HEARTBEAT_TIMEOUT_MS = 45_000;

export interface CallResponse {
  id: string;
  status: CallStatus;
  end_reason: CallEndReason | null;
  elapsed_seconds: number;
  balance: number;
  billed_minutes: number;
}

export function settle(store: Store, call: Call, now: number): void {
  if (call.status !== "active") {
    return;
  }

  const wallet = store.wallets.get(call.callerId);
  if (!wallet) {
    throw new HttpError(500, "Caller wallet not found");
  }

  const heartbeatDeadline = call.lastHeartbeatMs + HEARTBEAT_TIMEOUT_MS;
  const cutoff = Math.min(now, heartbeatDeadline);
  const due = Math.max(1, Math.ceil((cutoff - call.startedAtMs) / MINUTE_MS));

  while (call.billedMinutes < due && wallet.balanceRupees > 0) {
    wallet.balanceRupees -= 1;
    wallet.updatedAtMs = now;
    call.billedMinutes += 1;
  }

  const paidUntil = call.startedAtMs + call.billedMinutes * MINUTE_MS;

  if (wallet.balanceRupees === 0 && cutoff >= paidUntil) {
    call.status = "ended";
    call.endedAtMs = paidUntil;
    call.endReason = "insufficient_balance";
  } else if (now > heartbeatDeadline) {
    call.status = "ended";
    call.endedAtMs = cutoff;
    call.endReason = "heartbeat_timeout";
  }
}

export function settleAllActiveCalls(store: Store, clock: Clock): void {
  const now = clock.nowMs();
  for (const call of store.calls.values()) {
    if (call.status === "active") {
      settle(store, call, now);
    }
  }
}

function formatCallResponse(
  store: Store,
  call: Call,
  now: number,
): CallResponse {
  const wallet = store.wallets.get(call.callerId);
  const effectiveEnd =
    call.status === "ended" && call.endedAtMs !== null ? call.endedAtMs : now;
  const elapsedSeconds = Math.max(
    0,
    Math.floor((effectiveEnd - call.startedAtMs) / 1000),
  );

  return {
    id: call.id,
    status: call.status,
    end_reason: call.endReason,
    elapsed_seconds: elapsedSeconds,
    balance: wallet ? wallet.balanceRupees : 0,
    billed_minutes: call.billedMinutes,
  };
}

function getOwnedCall(store: Store, callId: string, callerId: string): Call {
  const call = store.calls.get(callId);
  if (!call) {
    throw new HttpError(404, "Call not found");
  }
  if (call.callerId !== callerId) {
    throw new HttpError(403, "Forbidden");
  }
  return call;
}

export function startCall(
  store: Store,
  clock: Clock,
  callerId: string,
  body: Record<string, unknown>,
): { created: boolean; call: CallResponse } {
  const listenerId =
    typeof body.listener_id === "string" ? body.listener_id.trim() : "";
  if (!listenerId) {
    throw new HttpError(400, "listener_id is required");
  }

  const listener = store.listeners.get(listenerId);
  if (!listener) {
    throw new HttpError(404, "Listener not found");
  }

  const now = clock.nowMs();
  for (const existing of store.calls.values()) {
    if (existing.callerId === callerId && existing.status === "active") {
      settle(store, existing, now);
      if (existing.status === "active") {
        return { created: false, call: formatCallResponse(store, existing, now) };
      }
    }
  }

  const wallet = store.wallets.get(callerId);
  if (!wallet) {
    throw new HttpError(404, "Wallet not found");
  }
  if (wallet.balanceRupees <= 0) {
    throw new HttpError(402, "Insufficient balance");
  }

  const call: Call = {
    id: `call_${crypto.randomBytes(8).toString("hex")}`,
    callerId,
    listenerId: listener.id,
    status: "active",
    ratePerMinuteRupees: listener.ratePerMinuteRupees,
    startedAtMs: now,
    lastHeartbeatMs: now,
    endedAtMs: null,
    endReason: null,
    billedMinutes: 0,
  };
  store.calls.set(call.id, call);
  settle(store, call, now);

  return { created: true, call: formatCallResponse(store, call, now) };
}

export function getCall(
  store: Store,
  clock: Clock,
  callerId: string,
  callId: string,
): CallResponse {
  const now = clock.nowMs();
  const call = getOwnedCall(store, callId, callerId);
  settle(store, call, now);
  return formatCallResponse(store, call, now);
}

export function heartbeatCall(
  store: Store,
  clock: Clock,
  callerId: string,
  callId: string,
): CallResponse {
  const now = clock.nowMs();
  const call = getOwnedCall(store, callId, callerId);
  settle(store, call, now);
  if (call.status === "active") {
    call.lastHeartbeatMs = now;
  }
  return formatCallResponse(store, call, now);
}

export function endCall(
  store: Store,
  clock: Clock,
  callerId: string,
  callId: string,
): CallResponse {
  const now = clock.nowMs();
  const call = getOwnedCall(store, callId, callerId);
  settle(store, call, now);
  if (call.status === "active") {
    call.status = "ended";
    call.endedAtMs = now;
    call.endReason = "hangup";
  }
  return formatCallResponse(store, call, now);
}
