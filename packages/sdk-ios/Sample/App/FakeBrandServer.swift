import CryptoKit
import Foundation

#if DEBUG
/// STANDS IN FOR YOUR OWN SERVER, debug builds only.
///
/// In production the app never holds the identify secret: after the customer logs in to YOUR system, your server
/// answers "sign this customer" with a timestamp and a signature, and the app hands those to `Loyaltte.identify`.
/// This sample has no brand server, so it signs locally with the mock's secret so the flow can be shown.
enum FakeBrandServer {
    static let identifySecret = "lps_mock_identify_secret_0001"

    /// hex(HMAC-SHA256(secret, "<customer>:<timestamp>:<install id>")): the install-bound form.
    static func sign(customerId: String, timestamp: Int, installId: String) -> String {
        let text = "\(customerId):\(timestamp):\(installId)"
        let mac = HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: SymmetricKey(data: Data(identifySecret.utf8)))
        return mac.map { String(format: "%02x", $0) }.joined()
    }
}
#endif
