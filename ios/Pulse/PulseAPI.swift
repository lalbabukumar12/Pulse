import Foundation

struct PulseAPI: Sendable {
    let baseURL: URL
    private let session: URLSession

    init(baseURL: URL = AppConfig.baseURL, session: URLSession = .shared) {
        self.baseURL = baseURL
        self.session = session
    }

    func requestOtp(phone: String) async throws -> OtpRequestResponse {
        try await send(
            method: "POST",
            path: "/auth/otp/request",
            body: OtpRequestBody(phone: phone),
            token: nil
        )
    }

    func verifyOtp(phone: String, code: String) async throws -> OtpVerifyResponse {
        try await send(
            method: "POST",
            path: "/auth/otp/verify",
            body: OtpVerifyBody(phone: phone, code: code),
            token: nil
        )
    }

    func getWallet(token: String) async throws -> WalletResponse {
        try await send(
            method: "GET",
            path: "/wallet",
            body: Optional<EmptyBody>.none,
            token: token
        )
    }

    func topUp(token: String, amount: Int) async throws -> WalletResponse {
        try await send(
            method: "POST",
            path: "/wallet/topups",
            body: TopupBody(amount: amount),
            token: token
        )
    }

    func startCall(token: String, listenerId: String) async throws -> CallResponse {
        try await send(
            method: "POST",
            path: "/calls",
            body: StartCallBody(listenerId: listenerId),
            token: token
        )
    }

    func getCall(token: String, callId: String) async throws -> CallResponse {
        try await send(
            method: "GET",
            path: "/calls/\(callId)",
            body: Optional<EmptyBody>.none,
            token: token
        )
    }

    func sendHeartbeat(token: String, callId: String) async throws -> CallResponse {
        try await send(
            method: "POST",
            path: "/calls/\(callId)/heartbeat",
            body: Optional<EmptyBody>.none,
            token: token
        )
    }

    func endCall(token: String, callId: String) async throws -> CallResponse {
        try await send(
            method: "POST",
            path: "/calls/\(callId)/end",
            body: Optional<EmptyBody>.none,
            token: token
        )
    }

    private func send<RequestBody: Encodable, ResponseBody: Decodable>(
        method: String,
        path: String,
        body: RequestBody?,
        token: String?
    ) async throws -> ResponseBody {
        let url = baseURL.appendingPathComponent(path.trimmingCharacters(in: CharacterSet(charactersIn: "/")))
        var request = URLRequest(url: url)
        request.httpMethod = method
        request.timeoutInterval = 10

        if let token {
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        }

        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = try JSONEncoder().encode(body)
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch let urlError as URLError {
            throw PulseAPIError.network(urlError)
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw PulseAPIError.invalidResponse
        }

        if (200...299).contains(httpResponse.statusCode) {
            do {
                return try JSONDecoder().decode(ResponseBody.self, from: data)
            } catch {
                throw PulseAPIError.invalidResponse
            }
        }

        if let apiError = try? JSONDecoder().decode(ApiErrorBody.self, from: data) {
            throw PulseAPIError.server(
                statusCode: httpResponse.statusCode,
                message: apiError.error
            )
        }

        throw PulseAPIError.server(
            statusCode: httpResponse.statusCode,
            message: "Something went wrong (error \(httpResponse.statusCode)). Please try again."
        )
    }
}

private struct EmptyBody: Encodable {}
