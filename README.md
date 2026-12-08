# Pulse

Pulse is a minimal paid audio-call prototype with a TypeScript/Node.js backend (`/backend`) and a SwiftUI iOS client (`/ios`). Media is mocked; the backend is the single source of truth for wallet balances and per-minute billing.

## Requirements

- **Backend**: Node.js (built and tested on Node `v26.12.0`; Node 20+ supported) and `npm`. Uses zero runtime dependencies (only `typescript` and `@types/node` for development).
- **iOS client**: macOS with Xcode and an iOS Simulator (SwiftUI, zero third-party libraries).

## Running the Backend

```bash
cd backend
npm install
npm run build
npm start
```

The server listens on `http://127.0.0.1:3000` (set `PORT` to override).

Verify it is running:

```bash
curl http://127.0.0.1:3000/health
```

## Running the iOS App

The iOS source files live in `ios/Pulse/`, with the backend URL configured in one place (`ios/Pulse/Config.swift` -> `http://localhost:3000`).

1. Make sure the backend is running on port `3000`.
2. Open **Xcode -> File -> New -> Project... -> iOS -> App** (`Product Name: Pulse`, `Interface: SwiftUI`, `Language: Swift`).
3. Remove Xcode's starter `ContentView.swift` and `PulseApp.swift`, then add all Swift files and the `Views/` folder from `ios/Pulse/` to the `Pulse` target.
4. In the target's **Info** settings (or `INFOPLIST_FILE`), apply the App Transport Security settings from `ios/Pulse/Info.plist` (`NSAllowsLocalNetworking = YES` and the `localhost` HTTP exception).
5. Select an iPhone Simulator and press **Cmd + R**.

See [ios/README.md](ios/README.md) for the same checklist.

## Test Account & Getting the OTP

On startup, the backend seeds:

- **Caller phone**: `+910000000001` (initial wallet balance: `₹0`)
- **Listener**: `"Asha"` (`listener_id`: `"listener_asha"`, rate: `₹1`/minute)

No SMS is sent when requesting an OTP:

1. Call `POST /auth/otp/request` with `{"phone":"+910000000001"}`.
2. The server logs `[OTP] phone=+910000000001 code=<6 digits>` to stdout **and** returns it in the JSON body as `dev_code`.
3. Codes expire after 2 minutes, are single-use, and allow at most 5 failed verification attempts.
4. In the iOS Login screen, tapping **Request OTP** displays `Dev code: <6 digits>` on screen so you can type it into the code field and tap **Verify**.

## Topping Up

### In the iOS App

After logging in, the Home screen shows your current server balance and a **Top up ₹2** button (`POST /wallet/topups` with `{"amount":2}`).

### With `curl`

```bash
# 1. Request OTP
curl -s -X POST http://127.0.0.1:3000/auth/otp/request \
  -H "Content-Type: application/json" \
  -d '{"phone":"+910000000001"}'

# 2. Verify OTP (replace 123456 with dev_code)
curl -s -X POST http://127.0.0.1:3000/auth/otp/verify \
  -H "Content-Type: application/json" \
  -d '{"phone":"+910000000001","code":"123456"}'

# 3. Top up ₹5 (replace <TOKEN> with token from verify)
curl -s -X POST http://127.0.0.1:3000/wallet/topups \
  -H "Authorization: Bearer <TOKEN>" \
  -H "Content-Type: application/json" \
  -d '{"amount":5}'

# 4. Check balance
curl -s http://127.0.0.1:3000/wallet \
  -H "Authorization: Bearer <TOKEN>"
```

## Running Tests

```bash
cd backend
npm run typecheck
npm test
```

All tests use `node:test` with an injectable fake clock (`createFakeClock`) and run without real waits or sleeps.

## API Reference

All endpoints accept and return JSON. Errors consistently return `{ "error": string }` with an HTTP `4xx`/`5xx` status code. Protected endpoints require `Authorization: Bearer <token>`.

### `GET /health`
- **Auth**: None
- **Response (`200`)**: `{ "ok": true, "service": "pulse-backend", "timestamp": string }`

### `POST /auth/otp/request`
- **Auth**: None
- **Request**: `{ "phone": string }`
- **Response (`200`)**: `{ "dev_code": string }`
- **Errors**: `400` if `phone` is missing; `404` if `phone` is unknown.

### `POST /auth/otp/verify`
- **Auth**: None
- **Request**: `{ "phone": string, "code": string }`
- **Response (`200`)**: `{ "token": string }`
- **Errors**: `400` if `phone`/`code` missing; `401` if invalid, expired (> 2 min), already used, or exceeded 5 failed attempts.

### `GET /wallet`
- **Auth**: Bearer token (`401` if missing/invalid/expired)
- **Response (`200`)**: `{ "balance": number }` (integer rupees)

### `POST /wallet/topups`
- **Auth**: Bearer token
- **Request**: `{ "amount": number }` (integer from `1` to `1000`)
- **Response (`200`)**: `{ "balance": number }`
- **Errors**: `400` for strings, decimals, `0`, negatives, `> 1000`, or invalid JSON.

### `POST /calls`
- **Auth**: Bearer token
- **Request**: `{ "listener_id": string }` (e.g. `"listener_asha"`)
- **Response (`201` on new call, `200` if caller already has an active call)**:
  ```json
  {
    "id": "call_...",
    "status": "active",
    "end_reason": null,
    "elapsed_seconds": 0,
    "balance": 4,
    "billed_minutes": 1
  }
  ```
- **Errors**: `400` if `listener_id` missing; `404` if listener unknown; `402` if wallet balance is `0`.

### `GET /calls/:id`
- **Auth**: Bearer token (caller must own the call; otherwise `403`)
- **Response (`200`)**: `{ "id": string, "status": "active" | "ended", "end_reason": "hangup" | "insufficient_balance" | "heartbeat_timeout" | null, "elapsed_seconds": number, "balance": number, "billed_minutes": number }`
- Settles billing at current time without updating `lastHeartbeatMs`.

### `POST /calls/:id/heartbeat`
- **Auth**: Bearer token (owner only)
- **Response (`200`)**: Same call object as `GET /calls/:id`.
- Settles first, then updates `lastHeartbeatMs` only if the call is still `active`.

### `POST /calls/:id/end`
- **Auth**: Bearer token (owner only)
- **Response (`200`)**: Same call object as `GET /calls/:id`.
- Settles first, then ends the call with `end_reason: "hangup"` if still `active`. Safe to repeat.

## Billing Choices

- **First minute debited on connect**: Calls cost ₹1 per started minute (`60s` costs ₹1; `61s` costs ₹2). Calling with balance `0` is rejected (`402`). Re-sending `POST /calls` while already in an active call returns that call without charging again.
- **Paid minute finishes before auto-end**: Once the caller's balance reaches `0`, the call stays active through `paidUntil = start + billed_minutes * 60s`. When `cutoff >= paidUntil` and `balance === 0`, `settle` ends the call at `paidUntil` with `end_reason: "insufficient_balance"`.
- **45-second heartbeat timeout**: `settle` caps billable time at `cutoff = min(now, lastHeartbeat + 45s)`. If `now > lastHeartbeat + 45s` (while not already ended for insufficient balance), the call ends at `cutoff` with `end_reason: "heartbeat_timeout"`, ensuring silent/disconnected clients are never billed past the 45s window.
- **In-memory storage resets on restart**: Users, wallets, listeners, OTPs, sessions, and calls live in in-memory `Map`s. Restarting the server resets all state back to the initial seeded caller (`+910000000001`, balance `₹0`) and listener (`Asha`).
