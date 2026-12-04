import CoreImage.CIFilterBuiltins
import LoyaltteSDK
import SwiftUI

private let ink = Color(red: 0.10, green: 0.11, blue: 0.20)
private let accent = Color(red: 0.36, green: 0.30, blue: 0.86)

struct RootView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        TabView(selection: $model.tab) {
            HomeView().tabItem { Label("Home", systemImage: "house") }.tag("home")
            MemberView().tabItem { Label("Card", systemImage: "creditcard") }.tag("member")
            InboxView().tabItem { Label("Inbox", systemImage: "tray") }.tag("inbox")
            PushView().tabItem { Label("Push", systemImage: "bell") }.tag("push")
        }
        .accentColor(accent)
    }
}

struct HomeView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationView {
            List {
                Section("SDK") {
                    row("Status", model.status)
                    row("SDK version", Loyaltte.sdkVersion)
                    row("Install id", Loyaltte.installId.map { String($0.prefix(13)) + "…" } ?? "–")
                    if let e = model.error { Text(e).font(.footnote).foregroundColor(.red) }
                }
                Section("Customer") {
                    Button("Sign in as Asha (fake brand server)") { Task { await model.signIn() } }
                    Button("Sign out", role: .destructive) { Task { await model.signOut() } }
                }
                Section("Events") {
                    Button("Track product_viewed") { model.track("product_viewed", ["sku": "K-1029", "price": 499.5]) }
                    Button("Track cart_added (with an email: dropped)") { model.track("cart_added", ["sku": "K-1029", "email": "asha@example.com"]) }
                    Button("Flush now") { Task { await model.flush() } }
                    row("Events the server has", "\(model.serverEvents)")
                }
                Section("Log") {
                    ForEach(Array(model.log.enumerated()), id: \.offset) { _, line in Text(line).font(.system(.footnote, design: .monospaced)) }
                }
            }
            .navigationTitle("Loyaltte SDK")
        }
        .navigationViewStyle(.stack)
    }

    private func row(_ k: String, _ v: String) -> some View {
        HStack { Text(k); Spacer(); Text(v).foregroundColor(.secondary).lineLimit(1) }
    }
}

struct MemberView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationView {
            ScrollView {
                if let c = model.card {
                    VStack(alignment: .leading, spacing: 18) {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                Text(c.tierName ?? "Member").font(.caption.weight(.semibold)).padding(.horizontal, 10).padding(.vertical, 4)
                                    .background(Color.white.opacity(0.2)).clipShape(Capsule())
                                Spacer()
                                Text(c.memberCode ?? "").font(.system(.footnote, design: .monospaced))
                            }
                            Text("\(c.pointsBalance)").font(.system(size: 52, weight: .bold, design: .rounded))
                            Text("points" + (c.pointsValue.map { " · worth \(c.currency) \($0)" } ?? "")).font(.subheadline)
                            if let soon = c.pointsExpiringSoon, soon > 0 { Text("\(soon) expire soon").font(.footnote).opacity(0.8) }
                        }
                        .foregroundColor(.white)
                        .padding(22)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .background(LinearGradient(colors: [ink, accent], startPoint: .topLeading, endPoint: .bottomTrailing))
                        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))

                        if let qr = c.qr {
                            VStack(spacing: 10) {
                                QRView(text: qr.payload).frame(width: 190, height: 190)
                                Text("Show this at the till").font(.footnote.weight(.semibold))
                                Text(qr.refreshAfter.map { "Refreshes after " + $0.formatted(date: .omitted, time: .shortened) } ?? "").font(.caption).foregroundColor(.secondary)
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 18)
                            .background(Color(.secondarySystemBackground))
                            .clipShape(RoundedRectangle(cornerRadius: 18, style: .continuous))
                        }
                    }
                    .padding()
                } else {
                    Text("Sign in on Home to see the member card.").foregroundColor(.secondary).padding(40)
                }
            }
            .navigationTitle(model.firstName.map { "Hi, \($0)" } ?? "Member card")
            .toolbar { Button { Task { await model.loadMember() } } label: { Image(systemName: "arrow.clockwise") } }
        }
        .navigationViewStyle(.stack)
    }
}

struct QRView: View {
    let text: String
    var body: some View {
        let filter = CIFilter.qrCodeGenerator()
        filter.message = Data(text.utf8)
        let image = filter.outputImage?.transformed(by: CGAffineTransform(scaleX: 8, y: 8))
        return Group {
            if let image, let cg = CIContext().createCGImage(image, from: image.extent) {
                Image(decorative: cg, scale: 1).interpolation(.none).resizable().scaledToFit()
            } else { Color.gray }
        }
    }
}

struct InboxView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationView {
            List {
                if let inbox = model.inbox {
                    ForEach(inbox.messages) { m in
                        VStack(alignment: .leading, spacing: 4) {
                            HStack {
                                if !m.read { Circle().fill(accent).frame(width: 8, height: 8) }
                                Text(m.title).font(.headline)
                            }
                            Text(m.body).font(.subheadline).foregroundColor(.secondary)
                            if let link = m.deepLink { Text(link).font(.caption).foregroundColor(accent) }
                        }
                        .swipeActions { Button("Delete", role: .destructive) { Task { await model.deleteMessage(m.id) } } }
                    }
                } else {
                    Text("Sign in on Home to see the inbox.").foregroundColor(.secondary)
                }
            }
            .navigationTitle("Inbox" + ((model.inbox?.unread ?? 0) > 0 ? " (\(model.inbox!.unread))" : ""))
            .toolbar { Button("Mark all read") { Task { await model.markAllRead() } } }
        }
        .navigationViewStyle(.stack)
    }
}

struct PushView: View {
    @EnvironmentObject var model: AppModel

    var body: some View {
        NavigationView {
            List {
                Section("Simulate a push") {
                    Text("Run in a terminal while the app is open:").font(.footnote)
                    Text("xcrun simctl push booted com.loyaltte.sample Sample/sample-push.json")
                        .font(.system(.footnote, design: .monospaced)).textSelection(.enabled)
                }
                Section("Receipts the server has") {
                    if model.serverReceipts.isEmpty { Text("none yet").foregroundColor(.secondary) }
                    ForEach(model.serverReceipts, id: \.self) { Text($0).font(.system(.footnote, design: .monospaced)) }
                    Button("Refresh") { Task { await model.refreshServer() } }
                }
                Section("What the app saw") {
                    ForEach(Array(model.log.filter { $0.hasPrefix("Push") || $0.hasPrefix("Opened") }.enumerated()), id: \.offset) { _, l in Text(l).font(.footnote) }
                }
            }
            .navigationTitle("Push")
        }
        .navigationViewStyle(.stack)
    }
}
