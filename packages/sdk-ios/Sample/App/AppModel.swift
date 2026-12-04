import LoyaltteSDK
import SwiftUI
import UserNotifications

/// Everything the sample does with the SDK, in one place (read this file to see the integration).
@MainActor
final class AppModel: NSObject, ObservableObject, UNUserNotificationCenterDelegate, LoyaltteDelegate {
    static let shared = AppModel()

    // The mock server of packages/sdk-spec (node packages/sdk-spec/mock/server.mjs --port 4012).
    static let baseURL = URL(string: UserDefaults.standard.string(forKey: "baseURL") ?? "http://127.0.0.1:4012")!
    static let publishableKey = UserDefaults.standard.string(forKey: "key") ?? "lak_mock_publishable_key_0001"
    static let memberPhone = "9876500001"

    @Published var status = "Starting…"
    @Published var firstName: String?
    @Published var card: MemberCard?
    @Published var inbox: Inbox?
    @Published var log: [String] = []
    @Published var serverEvents = 0
    @Published var serverReceipts: [String] = []
    @Published var tab = UserDefaults.standard.string(forKey: "tab") ?? "home"
    @Published var error: String?

    func note(_ line: String) { log.insert(line, at: 0); if log.count > 40 { log.removeLast() } }

    func start() async {
        do {
            var options = LoyaltteOptions()
            options.logLevel = .debug  // debug logging is off by default; the sample turns it on
            try Loyaltte.configure(publishableKey: Self.publishableKey, baseURL: Self.baseURL, options: options)
            Loyaltte.delegate = self
            // Receipts (delivered / opened / dismissed) and "where to go" for taps. We forward to ourselves so the
            // sample can show what arrived.
            Loyaltte.installNotificationHandling(forwardingTo: self) { [weak self] notification, link in
                Task { @MainActor in self?.note("Opened \(notification.messageId) → \(link?.absoluteString ?? "no link")") }
            }
            // Provisional authorisation: no system prompt, quiet delivery (so a simulator run needs no tap).
            _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge, .provisional])
            // The simulator has no APNs: hand over a made-up token the way didRegisterForRemoteNotifications would.
            Loyaltte.setPushToken(Data((0..<32).map { _ in UInt8.random(in: 0...255) }))
            status = "Configured"
            if ProcessInfo.processInfo.arguments.contains("-autodemo") { await demo() }
            await refreshServer()
        } catch {
            self.error = "\(error)"
            status = "Not configured"
        }
    }

    /// Asks the brand's server to sign this customer for this install. The sample has no server: debug builds sign
    /// locally with the mock's secret (FakeBrandServer); a release build would call your own API here.
    private func signatureFromBrandServer(customerId: String, installId: String) async throws -> (timestamp: Int, signature: String) {
        #if DEBUG
        let ts = Int(Date().timeIntervalSince1970)
        return (ts, FakeBrandServer.sign(customerId: customerId, timestamp: ts, installId: installId))
        #else
        throw LoyaltteError.invalidArgument("Call your own server for the signature.")
        #endif
    }

    func signIn() async {
        guard let install = Loyaltte.installId else { return }
        do {
            let (ts, signature) = try await signatureFromBrandServer(customerId: Self.memberPhone, installId: install)
            let result = try await Loyaltte.identify(customerId: Self.memberPhone, signature: signature, timestamp: ts)
            firstName = result.firstName
            status = result.isSignedIn ? "Signed in as \(result.firstName ?? "member")" : "Not a member"
            note("identify → \(result.status.rawValue)")
            await loadMember()
            await loadInbox()
        } catch { fail("identify", error) }
    }

    func signOut() async {
        await Loyaltte.signOut()
        card = nil; inbox = nil; firstName = nil
        status = "Signed out"
        note("signed out")
    }

    func track(_ name: String, _ properties: [String: Any] = [:]) {
        Loyaltte.track(name, properties: properties)
        note("track \(name)")
    }

    func flush() async {
        await Loyaltte.flush()
        note("flushed")
        await refreshServer()
    }

    func loadMember() async {
        do { card = try await Loyaltte.member() } catch { fail("member", error) }
    }

    func loadInbox() async {
        do { inbox = try await Loyaltte.inbox() } catch { fail("inbox", error) }
    }

    func markAllRead() async {
        _ = try? await Loyaltte.markAllRead()
        await loadInbox()
    }

    func deleteMessage(_ id: String) async {
        _ = try? await Loyaltte.delete([id])
        await loadInbox()
    }

    func demo() async {
        await signIn()
        track("product_viewed", ["sku": "K-1029", "price": 499.5, "email": "dropped@example.com"])
        track("cart_added", ["sku": "K-1029", "qty": 2])
        await flush()
    }

    private func fail(_ what: String, _ error: Error) {
        let text = (error as? LoyaltteError)?.localizedDescription ?? "\(error)"
        self.error = "\(what): \(text)"
        note("\(what) failed: \(text)")
    }

    // The mock's own view of what it received (debug only: a real server has no such endpoint).
    func refreshServer() async {
        guard let url = URL(string: "__mock/state", relativeTo: Self.baseURL),
              let (data, _) = try? await URLSession.shared.data(from: url),
              let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        serverEvents = (json["events"] as? [Any])?.count ?? 0
        serverReceipts = (json["receipts"] as? [String]) ?? []
    }

    // MARK: LoyaltteDelegate

    nonisolated func loyaltte(didFail error: LoyaltteError) {
        Task { @MainActor in self.note("SDK: \(error.code)") }
    }
    nonisolated func loyaltteSessionEnded() {
        Task { @MainActor in self.card = nil; self.inbox = nil; self.status = "Session ended: sign in again" }
    }

    // MARK: UNUserNotificationCenterDelegate (ours: Loyaltte forwards to it)

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification, withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void) {
        let title = notification.request.content.title
        Task { @MainActor in
            self.note("Push received: \(title)")
            try? await Task.sleep(nanoseconds: 800_000_000)
            await self.refreshServer()
        }
        completionHandler([.banner, .list, .sound])
    }
}
