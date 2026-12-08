import SwiftUI

struct ContentView: View {
    @ObservedObject var model: PulseAppModel

    var body: some View {
        switch model.screen {
        case .login:
            LoginView(model: model)
        case .home:
            HomeView(model: model)
        case .inCall(let call):
            InCallView(model: model, call: call)
        case .finished(let call):
            FinishedView(model: model, call: call)
        }
    }
}
