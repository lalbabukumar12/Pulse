import { Clock, systemClock } from "./clock.js";
import { Call, Listener, OtpRecord, Session, User, Wallet } from "./types.js";

export interface Store {
  users: Map<string, User>;
  wallets: Map<string, Wallet>;
  listeners: Map<string, Listener>;
  otps: Map<string, OtpRecord>;
  sessions: Map<string, Session>;
  calls: Map<string, Call>;
  findUserByPhone(phone: string): User | undefined;
}

export function createStore(clock: Clock = systemClock): Store {
  const users = new Map<string, User>();
  const wallets = new Map<string, Wallet>();
  const listeners = new Map<string, Listener>();
  const otps = new Map<string, OtpRecord>();
  const sessions = new Map<string, Session>();
  const calls = new Map<string, Call>();

  const store: Store = {
    users,
    wallets,
    listeners,
    otps,
    sessions,
    calls,
    findUserByPhone(phone: string): User | undefined {
      for (const user of users.values()) {
        if (user.phone === phone) {
          return user;
        }
      }
      return undefined;
    },
  };

  seedStore(store, clock);
  return store;
}

function seedStore(store: Store, clock: Clock): void {
  const nowMs = clock.nowMs();

  const caller: User = {
    id: "user_caller_1",
    phone: "+910000000001",
    role: "caller",
    createdAtMs: nowMs,
  };
  store.users.set(caller.id, caller);
  store.wallets.set(caller.id, {
    userId: caller.id,
    balanceRupees: 0,
    updatedAtMs: nowMs,
  });

  const asha: Listener = {
    id: "listener_asha",
    name: "Asha",
    ratePerMinuteRupees: 10,
    online: true,
    createdAtMs: nowMs,
  };
  store.listeners.set(asha.id, asha);
}
