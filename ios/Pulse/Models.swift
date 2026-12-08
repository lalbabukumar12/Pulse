import Foundation

enum CallStatus: String, Codable, Sendable, Equatable {
    case active
    case ended
}

enum CallEndReason: String, Codable, Sendable, Equatable {
    case hangup
    case insufficientBalance = "insufficient_balance"
    case heartbeatTimeout = "heartbeat_timeout"

    var plainMessage: String {
        switch self {
        case .hangup:
            return "You hung up."
        case .insufficientBalance:
            return "Your balance ran out."
        case .heartbeatTimeout:
            return "Connection lost."
        }
    }
}

struct OtpRequestBody: Codable, Sendable {
    let phone: String
}

struct OtpRequestResponse: Codable, Sendable {
    let devCode: String

    enum CodingKeys: String, CodingKey {
        case devCode = "dev_code"
    }
}

struct OtpVerifyBody: Codable, Sendable {
    let phone: String
    let code: String
}

struct OtpVerifyResponse: Codable, Sendable {
    let token: String
}

struct WalletResponse: Codable, Sendable {
    let balance: Int
}

struct TopupBody: Codable, Sendable {
    let amount: Int
}

struct StartCallBody: Codable, Sendable {
    let listenerId: String

    enum CodingKeys: String, CodingKey {
        case listenerId = "listener_id"
    }
}

struct CallResponse: Codable, Sendable, Equatable {
    let id: String
    let status: CallStatus
    let endReason: CallEndReason?
    let elapsedSeconds: Int
    let balance: Int
    let billedMinutes: Int

    enum CodingKeys: String, CodingKey {
        case id
        case status
        case endReason = "end_reason"
        case elapsedSeconds = "elapsed_seconds"
        case balance
        case billedMinutes = "billed_minutes"
    }

    var formattedElapsedTime: String {
        let minutes = elapsedSeconds / 60
        let seconds = elapsedSeconds % 60
        return String(format: "%02d:%02d", minutes, seconds)
    }
}

struct ApiErrorBody: Codable, Sendable {
    let error: String
}

enum AppScreen: Equatable {
    case login
    case home
    case inCall(CallResponse)
    case finished(CallResponse)
}

enum PulseAPIError: Error, Sendable {
    case server(statusCode: Int, message: String)
    case invalidResponse
    case network(URLError)

    var plainMessage: String {
        switch self {
        case .server(let statusCode, let message):
            if statusCode == 402 {
                return "Your balance is ₹0. Please top up before calling."
            }
            return message
        case .invalidResponse:
            return "The server sent an unexpected reply. Please try again."
        case .network(let urlError):
            switch urlError.code {
            case .notConnectedToInternet, .networkConnectionLost:
                return "No internet connection. Check your network and try again."
            case .cannotConnectToHost, .cannotFindHost:
                return "Could not reach the Pulse server. Make sure it is running."
            case .timedOut:
                return "The request took too long. Please try again."
            default:
                return "Network error. Please try again."
            }
        }
    }
}
