import SwiftUI

struct InCallView: View {
    @ObservedObject var model: PulseAppModel
    let call: CallResponse

    var body: some View {
        VStack(spacing: 24) {
            Spacer()

            Text("In call with Asha")
                .font(.title2.bold())

            Text(call.formattedElapsedTime)
                .font(.system(size: 52, weight: .semibold, design: .monospaced))

            Text("Balance: ₹\(call.balance)")
                .font(.headline.monospacedDigit())
                .foregroundStyle(.secondary)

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

            Button {
                Task { await model.endActiveCall() }
            } label: {
                Text("End")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .tint(.red)
            .disabled(model.isBusy)
        }
        .padding()
    }
}
