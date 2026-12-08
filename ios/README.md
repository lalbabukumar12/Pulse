# Pulse iOS Client

SwiftUI client for Pulse (no third-party libraries).

## Creating the Xcode Project (macOS)

Because this repository was authored on Windows where `xcodebuild` is not available, create the `.xcodeproj` in Xcode on macOS and add the existing Swift files:

1. Start the backend on your Mac:
   ```bash
   cd backend
   npm install
   npm run build
   npm start
   ```
   The server listens on `http://127.0.0.1:3000` (configured in `ios/Pulse/Config.swift` as `http://localhost:3000` for the iOS Simulator).

2. Open **Xcode** -> **File -> New -> Project...**
   - Choose **iOS -> App**, click **Next**.
   - **Product Name**: `Pulse`
   - **Interface**: `SwiftUI`
   - **Language**: `Swift`
   - **Storage**: `None`, uncheck tests if not needed, click **Next**.
   - Save into a temporary folder (or directly under `ios/`), then replace the template `PulseApp.swift` and `ContentView.swift` with the files in `ios/Pulse/`.

3. Add the files in `ios/Pulse/` to the `Pulse` target:
   - Delete Xcode's starter `ContentView.swift` and `PulseApp.swift`.
   - Drag `Config.swift`, `Models.swift`, `PulseAPI.swift`, `PulseAppModel.swift`, `ContentView.swift`, `PulseApp.swift`, and the `Views/` folder into the `Pulse` group in Xcode (ensure **Target Membership: Pulse** is checked).

4. Configure App Transport Security for `http://localhost:3000`:
   - In the target's **Info** tab (Custom iOS Target Properties), add **App Transport Security Settings** (`NSAppTransportSecurity`) with **Allow Local Networking** (`NSAllowsLocalNetworking`) = `YES` (or set `INFOPLIST_FILE` to `ios/Pulse/Info.plist`, or merge the keys from `ios/Pulse/Info.plist`).

5. Select an **iPhone Simulator** and press **Cmd + R** (`Product -> Run`).
