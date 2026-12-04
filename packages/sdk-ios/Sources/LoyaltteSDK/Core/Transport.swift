import Foundation

/// One HTTP request, already built.
struct HTTPRequestSpec: Sendable {
    var method: String
    var url: URL
    var headers: [String: String]
    var body: Data?
}

enum HTTPOutcome: Sendable {
    /// Any answer from the server (headers lower-cased).
    case response(status: Int, headers: [String: String], body: Data)
    /// No answer: offline, timeout, connection reset or a lost reply.
    case failure(String)
}

protocol HTTPTransport: Sendable { func send(_ request: HTTPRequestSpec) async -> HTTPOutcome }

/// URLSession with nothing persisted: no cache, no cookies, no credentials storage. TLS 1.2 or newer; App
/// Transport Security stays on (the only plain-HTTP address the SDK accepts is a local mock in debug builds).
final class URLSessionTransport: HTTPTransport, @unchecked Sendable {
    private let session: URLSession
    private let redirects = RedirectPolicy()

    /// `followsHTTPSRedirects`: false for the API (a redirect would carry the key and install secret elsewhere).
    init(timeout: TimeInterval = 30, followsHTTPSRedirects: Bool = false) {
        redirects.allowsHTTPS = followsHTTPSRedirects
        let c = URLSessionConfiguration.ephemeral
        c.urlCache = nil
        c.httpCookieStorage = nil
        c.urlCredentialStorage = nil
        c.requestCachePolicy = .reloadIgnoringLocalAndRemoteCacheData
        c.timeoutIntervalForRequest = timeout
        c.timeoutIntervalForResource = timeout * 2
        c.waitsForConnectivity = false
        c.tlsMinimumSupportedProtocolVersion = .TLSv12
        session = URLSession(configuration: c, delegate: redirects, delegateQueue: nil)
    }

    func send(_ request: HTTPRequestSpec) async -> HTTPOutcome {
        var r = URLRequest(url: request.url)
        r.httpMethod = request.method
        r.httpBody = request.body
        for (k, v) in request.headers { r.setValue(v, forHTTPHeaderField: k) }
        let holder = TaskHolder()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { (c: CheckedContinuation<HTTPOutcome, Never>) in
                let task = session.dataTask(with: r) { data, response, error in
                    if let http = response as? HTTPURLResponse {
                        var headers: [String: String] = [:]
                        for (k, v) in http.allHeaderFields { headers["\(k)".lowercased()] = "\(v)" }
                        c.resume(returning: .response(status: http.statusCode, headers: headers, body: data ?? Data()))
                    } else {
                        c.resume(returning: .failure((error as? URLError).map { "\($0.code.rawValue)" } ?? "no response"))
                    }
                }
                holder.set(task)
                task.resume()
            }
        } onCancel: { holder.cancel() }
    }
}

private final class RedirectPolicy: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    var allowsHTTPS = false
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        if allowsHTTPS, request.url?.scheme?.lowercased() == "https" { completionHandler(request) } else { completionHandler(nil) }
    }
}

private final class TaskHolder: @unchecked Sendable {
    private let lock = NSLock()
    private var task: URLSessionTask?
    private var cancelled = false
    func set(_ t: URLSessionTask) {
        lock.lock(); task = t; let c = cancelled; lock.unlock()
        if c { t.cancel() }
    }
    func cancel() {
        lock.lock(); cancelled = true; let t = task; lock.unlock()
        t?.cancel()
    }
}

/// The SDK operations (operation ids of `openapi.yaml`) and where they live.
enum Operation: String, Sendable {
    case getConfig, registerDevice, unregisterDevice, identify, signOut, trackEvents, sendReceipt
    case optOut, setConsent, listInbox, markInboxRead, deleteInbox, getMember

    var method: String { self == .getConfig ? "GET" : "POST" }
    var path: String {
        switch self {
        case .getConfig: return "config"
        case .registerDevice: return "devices"
        case .unregisterDevice: return "devices/unregister"
        case .identify: return "identify"
        case .signOut: return "sign-out"
        case .trackEvents: return "events"
        case .sendReceipt: return "receipts"
        case .optOut: return "opt-out"
        case .setConsent: return "consent"
        case .listInbox: return "inbox"
        case .markInboxRead: return "inbox/read"
        case .deleteInbox: return "inbox/delete"
        case .getMember: return "member"
        }
    }
}

/// Builds requests: the key and SDK headers on every call, the install secret when there is one.
struct RequestBuilder: Sendable {
    let baseURL: URL
    let publishableKey: String
    let sdkIdentifier: String

    func make(_ op: Operation, body: [String: Any]?, deviceSecret: String?) -> HTTPRequestSpec {
        var headers = [
            "X-Loyaltte-Key": publishableKey,
            "X-Loyaltte-SDK": sdkIdentifier,
            "Accept": "application/json",
        ]
        if let s = deviceSecret { headers["X-Loyaltte-Device-Secret"] = s }
        var data: Data?
        if op.method != "GET" {
            headers["Content-Type"] = "application/json"
            data = try? JSONSerialization.data(withJSONObject: body ?? [:], options: [.sortedKeys])
        }
        let url = baseURL.appendingPathComponent("api/v1/sdk/\(op.path)")
        return HTTPRequestSpec(method: op.method, url: url, headers: headers, body: data)
    }
}

/// The server's error envelope: `{"error": {"code", "message", "requestId"}}`.
struct ServerProblem: Sendable {
    var status: Int
    var code: String
    var message: String
    var retryAfter: Int?

    init(status: Int, headers: [String: String], body: Data) {
        self.status = status
        let error = ((try? JSONSerialization.jsonObject(with: body)) as? [String: Any])?["error"] as? [String: Any]
        code = (error?["code"] as? String) ?? "HTTP_\(status)"
        message = (error?["message"] as? String) ?? "The server answered \(status)."
        retryAfter = headers["retry-after"].flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }
    }
}
