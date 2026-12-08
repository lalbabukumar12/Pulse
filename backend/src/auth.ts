import crypto from "node:crypto";
import http from "node:http";
import { Clock } from "./clock.js";
import { HttpError } from "./http.js";
import { Store } from "./store.js";
import { User } from "./types.js";

export const OTP_TTL_MS = 2 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function requestOtp(
  store: Store,
  clock: Clock,
  body: Record<string, unknown>,
): { dev_code: string } {
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  if (!phone) {
    throw new HttpError(400, "phone is required");
  }

  const user = store.findUserByPhone(phone);
  if (!user) {
    throw new HttpError(404, "Unknown phone number");
  }

  const nowMs = clock.nowMs();
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");

  store.otps.set(phone, {
    phone,
    code,
    expiresAtMs: nowMs + OTP_TTL_MS,
    attempts: 0,
    createdAtMs: nowMs,
  });

  console.log(`[OTP] phone=${phone} code=${code}`);
  return { dev_code: code };
}

export function verifyOtp(
  store: Store,
  clock: Clock,
  body: Record<string, unknown>,
): { token: string } {
  const phone = typeof body.phone === "string" ? body.phone.trim() : "";
  const code = typeof body.code === "string" ? body.code.trim() : "";
  if (!phone || !code) {
    throw new HttpError(400, "phone and code are required");
  }

  const otp = store.otps.get(phone);
  if (!otp) {
    throw new HttpError(401, "Invalid or expired OTP");
  }

  const nowMs = clock.nowMs();
  if (nowMs >= otp.expiresAtMs) {
    store.otps.delete(phone);
    throw new HttpError(401, "OTP expired");
  }

  if (otp.attempts >= OTP_MAX_ATTEMPTS) {
    store.otps.delete(phone);
    throw new HttpError(401, "Maximum OTP attempts exceeded");
  }

  if (otp.code !== code) {
    otp.attempts += 1;
    if (otp.attempts >= OTP_MAX_ATTEMPTS) {
      store.otps.delete(phone);
      throw new HttpError(401, "Maximum OTP attempts exceeded");
    }
    throw new HttpError(401, "Invalid OTP");
  }

  store.otps.delete(phone);

  const user = store.findUserByPhone(phone);
  if (!user) {
    throw new HttpError(404, "Unknown phone number");
  }

  const token = crypto.randomBytes(24).toString("hex");
  store.sessions.set(token, {
    token,
    userId: user.id,
    createdAtMs: nowMs,
    expiresAtMs: nowMs + SESSION_TTL_MS,
  });

  return { token };
}

export function requireAuth(
  req: http.IncomingMessage,
  store: Store,
  clock: Clock,
): User {
  const header = req.headers.authorization;
  if (typeof header !== "string") {
    throw new HttpError(401, "Missing or invalid authorization token");
  }

  const match = /^Bearer\s+(\S+)$/.exec(header.trim());
  if (!match) {
    throw new HttpError(401, "Missing or invalid authorization token");
  }

  const token = match[1];
  const session = store.sessions.get(token);
  if (!session) {
    throw new HttpError(401, "Invalid or expired session");
  }

  if (clock.nowMs() >= session.expiresAtMs) {
    store.sessions.delete(token);
    throw new HttpError(401, "Invalid or expired session");
  }

  const user = store.users.get(session.userId);
  if (!user) {
    throw new HttpError(401, "Invalid or expired session");
  }

  return user;
}
