import SwiftUI

struct HomeView: View {
    @ObservedObject var model: PulseAppModel

    var body: some View {
        VStack(spacing: 24) {
            Text("Pulse")
                .font(.largeTitle.bold())

            VStack(spacing: 8) {
                Text("Wallet Balance")
                    .font(.subheadline)
                    .foregroundStyle(.secondary)

                Text("₹\(model.balance)")
                    .font(.system(size: 48, weight: .bold, design: .rounded))
                    .monospacedDigit()
            }
            .padding()
            .frame(maxWidth: .infinity)
            .background(Color.secondary.opacity(0.12))
            .clipShape(RoundedRectangle(cornerRadius: 12))

            Button {
                Task { await model.topUpTwoRupees() }
            } label: {
                Text("Top up ₹2")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.bordered)
            .disabled(model.isBusy)

            Button {
                Task { await model.startCallWithAsha() }
            } label: {
                Text("Call Asha")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .disabled(model.isBusy)

            if model.isBusy {
                ProgressView()
            }

            if let errorMessage = model.errorMessage {
                Text(errorMessage)
                    .font(.footnote)
                    .foregroundStyle(.red)
                    .multilineTextAlignment(.center)
            }

            Spacer()
        }
        .padding()
    }
}
