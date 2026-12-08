import SwiftUI

struct LoginView: View {
    @ObservedObject var model: PulseAppModel

    var body: some View {
        VStack(spacing: 20) {
            Text("Pulse")
                .font(.largeTitle.bold())

            Text("Sign in with your phone number")
                .font(.subheadline)
                .foregroundStyle(.secondary)

            VStack(alignment: .leading, spacing: 8) {
                Text("Phone")
                    .font(.caption)
                    .foregroundStyle(.secondary)

                TextField("+910000000001", text: $model.phone)
                    .textFieldStyle(.roundedBorder)
                    .keyboardType(.phonePad)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
            }

            Button {
                Task { await model.requestOtp() }
            } label: {
                Text("Request OTP")
                    .frame(maxWidth: .infinity)
            }
            .buttonStyle(.borderedProminent)
            .disabled(model.isBusy)

            if let devCode = model.devCode {
                Text("Dev code: \(devCode)")
                    .font(.headline.monospacedDigit())
                    .padding(.vertical, 6)
                    .padding(.horizontal, 12)
                    .background(Color.secondary.opacity(0.15))
                    .clipShape(RoundedRectangle(cornerRadius: 8))

                VStack(alignment: .leading, spacing: 8) {
                    Text("Enter 6-digit code")
                        .font(.caption)
                        .foregroundStyle(.secondary)

                    TextField("123456", text: $model.otpCode)
                        .textFieldStyle(.roundedBorder)
                        .keyboardType(.numberPad)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                }

                Button {
                    Task { await model.verifyOtp() }
                } label: {
                    Text("Verify")
                        .frame(maxWidth: .infinity)
                }
                .buttonStyle(.borderedProminent)
                .disabled(model.isBusy)
            }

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
