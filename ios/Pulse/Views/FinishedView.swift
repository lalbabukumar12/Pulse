import SwiftUI

struct FinishedView: View {
    @ObservedObject var model: PulseAppModel
    let call: CallResponse

    var body: some View {
        VStack(spacing: 24) {
            Spacer()

            Text("Call Ended")
                .font(.largeTitle.bold())

            Text(call.endReason?.plainMessage ?? "The call has ended.")
                .font(.title3)
                .multilineTextAlignment(.center)

            VStack(spacing: 8) {
                Text("Duration: \(call.formattedElapsedTime)")
                    .font(.headline.monospacedDigit())
                Text("Remaining balance: ₹\(call.balance)")
                    .font(.subheadline.monospacedDigit())
                    .foregroundStyle(.secondary)
            }

            Spacer()

            Button {
                Task { await model.returnHome() }
            } label: {
                Text("Return Home")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .disabled(model.isBusy)
        }
        .padding()
    }
}
