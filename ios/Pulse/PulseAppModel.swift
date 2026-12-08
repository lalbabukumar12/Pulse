import Foundation

@MainActor
final class PulseAppModel: ObservableObject {
    @Published var screen: AppScreen = .login
    @Published var phone: String = "+910000000001"
    @Published var devCode: String?
    @Published var otpCode: String = ""
    @Published var balance: Int = 0
    @Published var isBusy: Bool = false
    @Published var errorMessage: String?

    private let api: PulseAPI
    private var token: String?
    private var pollTask: Task<Void, Never>?
    private var heartbeatTask: Task<Void, Never>?

    init(api: PulseAPI = PulseAPI()) {
        self.api = api
    }

    // MARK: - Auth

    func requestOtp() async {
        guard !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let response = try await api.requestOtp(phone: phone)
            devCode = response.devCode
        } catch {
            errorMessage = friendlyMessage(for: error)
        }
    }

    func verifyOtp() async {
        guard !isBusy else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let response = try await api.verifyOtp(phone: phone, code: otpCode)
            token = response.token
            otpCode = ""
            devCode = nil
            screen = .home
            let wallet = try await api.getWallet(token: response.token)
            balance = wallet.balance
        } catch {
            errorMessage = friendlyMessage(for: error)
        }
    }

    // MARK: - Home / Wallet

    func refreshBalance() async {
        guard !isBusy, let token else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let wallet = try await api.getWallet(token: token)
            balance = wallet.balance
        } catch {
            handleAuthenticatedError(error)
        }
    }

    func topUpTwoRupees() async {
        guard !isBusy, let token else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let wallet = try await api.topUp(token: token, amount: 2)
            balance = wallet.balance
        } catch {
            handleAuthenticatedError(error)
        }
    }

    func startCallWithAsha() async {
        guard !isBusy, let token else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let call = try await api.startCall(token: token, listenerId: "listener_asha")
            balance = call.balance
            if call.status == .ended {
                stopCallLoops()
                screen = .finished(call)
            } else {
                screen = .inCall(call)
                startCallLoops(callId: call.id)
            }
        } catch {
            handleAuthenticatedError(error)
        }
    }

    // MARK: - In Call

    func endActiveCall() async {
        guard !isBusy, let token, case .inCall(let call) = screen else { return }
        isBusy = true
        errorMessage = nil
        defer { isBusy = false }

        do {
            let ended = try await api.endCall(token: token, callId: call.id)
            applyCallUpdate(ended, expectedCallId: call.id)
        } catch {
            if case .inCall = screen {
                handleAuthenticatedError(error)
            }
        }
    }

    func returnHome() async {
        stopCallLoops()
        errorMessage = nil
        screen = .home
        await refreshBalance()
    }

    // MARK: - Call Loops

    private func startCallLoops(callId: String) {
        stopCallLoops()

        pollTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 1_000_000_000)
                guard !Task.isCancelled, let self else { break }
                await self.pollCallOnce(callId: callId)
            }
        }

        heartbeatTask = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(nanoseconds: 15_000_000_000)
                guard !Task.isCancelled, let self else { break }
                await self.sendHeartbeatOnce(callId: callId)
            }
        }
    }

    private func stopCallLoops() {
        pollTask?.cancel()
        pollTask = nil
        heartbeatTask?.cancel()
        heartbeatTask = nil
    }

    private func pollCallOnce(callId: String) async {
        guard let token, case .inCall(let active) = screen, active.id == callId else {
            return
        }

        do {
            let updated = try await api.getCall(token: token, callId: callId)
            guard !Task.isCancelled else { return }
            applyCallUpdate(updated, expectedCallId: callId)
        } catch {
            guard !Task.isCancelled, case .inCall(let current) = screen, current.id == callId else {
                return
            }
            handleAuthenticatedError(error)
        }
    }

    private func sendHeartbeatOnce(callId: String) async {
        guard let token, case .inCall(let active) = screen, active.id == callId else {
            return
        }

        do {
            let updated = try await api.sendHeartbeat(token: token, callId: callId)
            guard !Task.isCancelled else { return }
            applyCallUpdate(updated, expectedCallId: callId)
        } catch {
            guard !Task.isCancelled, case .inCall(let current) = screen, current.id == callId else {
                return
            }
            handleAuthenticatedError(error)
        }
    }

    private func applyCallUpdate(_ updated: CallResponse, expectedCallId: String) {
        guard case .inCall(let active) = screen, active.id == expectedCallId else {
            return
        }
        balance = updated.balance
        if updated.status == .ended {
            stopCallLoops()
            screen = .finished(updated)
        } else {
            screen = .inCall(updated)
        }
    }

    // MARK: - Errors

    private func handleAuthenticatedError(_ error: Error) {
        if case PulseAPIError.server(let statusCode, _) = error, statusCode == 401 {
            stopCallLoops()
            token = nil
            screen = .login
            errorMessage = "Your session expired. Please sign in again."
            return
        }
        errorMessage = friendlyMessage(for: error)
    }

    private func friendlyMessage(for error: Error) -> String {
        if let apiError = error as? PulseAPIError {
            return apiError.plainMessage
        }
        return "Something went wrong. Please try again."
    }
}
