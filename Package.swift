// swift-tools-version:5.9
import PackageDescription

// Swift Package Manager needs Package.swift at the root of the repository, but the SDK lives in
// packages/sdk-ios inside a monorepo. This manifest is the install entry: it points at that folder, so
//
//     .package(url: "https://github.com/apurvtyagi/loyaltte-sdks.git", from: "1.0.0")
//
// resolves the `LoyaltteSDK` library. It adds nothing else: the JavaScript workspace ignores this file, and the
// development manifest (with the tests) is packages/sdk-ios/Package.swift. Keep the two targets in step.
let package = Package(
    name: "LoyaltteSDK",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [.library(name: "LoyaltteSDK", targets: ["LoyaltteSDK"])],
    targets: [
        .target(
            name: "LoyaltteSDK",
            path: "packages/sdk-ios/Sources/LoyaltteSDK",
            resources: [.process("PrivacyInfo.xcprivacy")]
        )
    ]
)
