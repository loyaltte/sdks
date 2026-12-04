import Foundation

/// A push or an inbox message carries any string as its link, so only two kinds are ever handed to Dart: an `https` page,
/// or a link under a URL scheme this app declares (`CFBundleURLTypes`). Pictures must be `https`.
enum SafeLink {
    private static let never: Set<String> = [
        "http", "file", "javascript", "data", "tel", "sms", "mailto", "itms-apps", "itms", "blob", "ftp", "content", "intent",
    ]

    static var ownSchemes: Set<String> {
        let types = Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] ?? []
        return Set(types.flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] }.map { $0.lowercased() })
    }

    static func link(_ raw: String?, own: Set<String> = ownSchemes) -> String? {
        guard let raw, !raw.isEmpty, !raw.unicodeScalars.contains(where: { $0.value <= 0x20 || $0.value == 0x7f }),
            let parts = URLComponents(string: raw), let scheme = parts.scheme?.lowercased()
        else { return nil }
        if scheme == "https" { return (parts.host?.isEmpty == false) ? raw : nil }
        if never.contains(scheme) { return nil }
        return own.contains(scheme) ? raw : nil
    }

    static func image(_ raw: String?) -> String? {
        guard let raw, raw.lowercased().hasPrefix("https://") else { return nil }
        return link(raw, own: [])
    }
}
