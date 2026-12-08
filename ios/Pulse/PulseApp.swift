import SwiftUI

@main
struct PulseApp: App {
    @StateObject private var model = PulseAppModel()

    var body: some Scene {
        WindowGroup {
            ContentView(model: model)
        }
    }
}
