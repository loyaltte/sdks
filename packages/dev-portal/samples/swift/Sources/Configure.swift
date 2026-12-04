// region configure
import LoyaltteSDK
import SwiftUI

// docs: @main
struct MyApp: App {
    init() {
        try? Loyaltte.configure(
            publishableKey: "lak_…", // safe to ship
            baseURL: URL(string: "https://api.loyaltte.com")!,
            debug: false)
    }
    var body: some Scene { WindowGroup { Text("Hello") } }
}
// endregion
