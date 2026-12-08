# Design Notes

## Key Design Decisions & Trade-offs

### 1. Single synchronous `settle(store, call, now)` function (`backend/src/calls.ts`)
All billing state transitions—connecting (`startCall`), polling (`getCall`), heartbeating (`heartbeatCall`), hanging up (`endCall`), and the 1-second server sweep (`settleAllActiveCalls`)—funnel through `settle`.
- **Why**: Keeping all math in one place avoids drift between endpoints and guarantees that `cutoff`, `due`, `paidUntil`, `insufficient_balance`, and `heartbeat_timeout` follow one consistent set of rules.
- **Trade-off**: Because the server does not push events over WebSockets, the iOS client must poll `GET /calls/:id` every second and send `POST /calls/:id/heartbeat` every 15 seconds.

### 2. Synchronous in-memory `Map` store (`backend/src/store.ts`)
Users, wallets, listeners, OTPs, sessions, and calls are stored in plain JavaScript `Map`s, and every handler reads and writes store state synchronously after `readJsonObject(req)` completes (no `await` between checking balance/call state and mutating it).
- **Why**: In single-process Node.js, synchronous read-modify-write makes concurrent request races (e.g. double-tapped `POST /calls` or overlapping timer + `endCall`) impossible without locks or database transactions.
- **Trade-off**: All state disappears when the server restarts, and horizontal scaling across multiple backend processes is not possible without moving state into an external database.

### 3. Injectable `Clock` (`backend/src/clock.ts`)
Every time-dependent function accepts a `Clock` (`now()`, `nowMs()`). Production wires `systemClock`; tests wire `createFakeClock()`.
- **Why**: Allows deterministic testing of 2-minute OTP expiry, 60s vs. 61s minute boundaries, 45s heartbeat timeouts, and 120s auto-termination in milliseconds with zero real sleeps.
- **Trade-off**: `clock` has to be threaded through server, auth, wallet, and call functions.

### 4. Zero-runtime-dependency Node HTTP server (`backend/src/server.ts`, `backend/src/http.ts`)
The backend uses only Node's built-in `node:http`, `node:crypto`, and `node:test` modules, with `typescript` and `@types/node` as devDependencies.
- **Why**: Minimal install footprint, fast builds, and small, easy-to-audit code (~500 lines total across `backend/src/`).
- **Trade-off**: Routing uses explicit regex/pathname checks and JSON parsing is hand-rolled (`readJsonObject` with a 64 KB limit and object validation), which would become tedious as route count grows.

### 5. Idempotent call start & end, plus client `isBusy` lock
- `POST /calls` checks for an existing active call for the caller (settling it first) and returns it without charging if still active.
- `POST /calls/:id/end` settles first, ends only if active, and is safe to repeat.
- On iOS (`PulseAppModel.swift`), `@MainActor` functions set `isBusy = true` synchronously before the first `await` and disable action buttons while busy.
- **Why**: Prevents double taps or network retries from creating duplicate charges or inconsistent call state.
- **Trade-off**: A caller is limited to one active call at a time.

### 6. Client loop cancellation & stale-response guards (`ios/Pulse/PulseAppModel.swift`)
`PulseAppModel` runs two independent `Task` loops (`pollTask` every 1s and `heartbeatTask` every 15s) while `.inCall`, cancels both immediately in `stopCallLoops()` when `status == .ended`, and checks `!Task.isCancelled` plus `guard case .inCall(let active) = screen, active.id == expectedCallId` after every `await`.
- **Why**: An in-flight poll or heartbeat response arriving right after hangup or auto-end cannot overwrite `.finished` or reopen the call screen.
- **Trade-off**: `InCallView` updates elapsed time in 1-second server poll steps rather than interpolating locally, so the displayed timer strictly reflects the server's clock and state.

## What the AI got wrong and I fixed by hand

