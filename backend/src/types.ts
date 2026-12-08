/** Monetary amounts are stored as non-negative integer rupees. */
export type Rupees = number;

export type UserRole = "caller" | "listener";

export interface User {
  id: string;
  phone: string;
  role: UserRole;
  createdAtMs: number;
}

export interface Wallet {
  userId: string;
  balanceRupees: Rupees;
  updatedAtMs: number;
}

export interface Listener {
  id: string;
  name: string;
  ratePerMinuteRupees: Rupees;
  online: boolean;
  createdAtMs: number;
}

export interface OtpRecord {
  phone: string;
  code: string;
  expiresAtMs: number;
  attempts: number;
  createdAtMs: number;
}

export interface Session {
  token: string;
  userId: string;
  createdAtMs: number;
  expiresAtMs: number;
}

export type CallStatus = "ringing" | "active" | "ended";

export interface Call {
  id: string;
  callerId: string;
  listenerId: string;
  status: CallStatus;
  ratePerMinuteRupees: Rupees;
  startedAtMs: number;
  answeredAtMs: number | null;
  endedAtMs: number | null;
  billedRupees: Rupees;
}
