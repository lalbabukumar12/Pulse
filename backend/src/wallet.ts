import { Clock } from "./clock.js";
import { HttpError } from "./http.js";
import { Store } from "./store.js";

export const MIN_TOPUP_RUPEES = 1;
export const MAX_TOPUP_RUPEES = 1000;

export function getWalletBalance(
  store: Store,
  userId: string,
): { balance: number } {
  const wallet = store.wallets.get(userId);
  if (!wallet) {
    throw new HttpError(404, "Wallet not found");
  }
  return { balance: wallet.balanceRupees };
}

export function topupWallet(
  store: Store,
  clock: Clock,
  userId: string,
  body: Record<string, unknown>,
): { balance: number } {
  const { amount } = body;
  if (
    typeof amount !== "number" ||
    !Number.isInteger(amount) ||
    amount < MIN_TOPUP_RUPEES ||
    amount > MAX_TOPUP_RUPEES
  ) {
    throw new HttpError(
      400,
      `amount must be an integer from ${MIN_TOPUP_RUPEES} to ${MAX_TOPUP_RUPEES}`,
    );
  }

  const wallet = store.wallets.get(userId);
  if (!wallet) {
    throw new HttpError(404, "Wallet not found");
  }

  wallet.balanceRupees += amount;
  wallet.updatedAtMs = clock.nowMs();
  return { balance: wallet.balanceRupees };
}
