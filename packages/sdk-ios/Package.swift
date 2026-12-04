// swift-tools-version:5.9
import PackageDescription

// The development manifest (tests live here). Clients install from the repository root: see ../../Package.swift.
let package = Package(
    name: "LoyaltteSDK",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [.library(name: "LoyaltteSDK", targets: ["LoyaltteSDK"])],
    targets: [
        .target(name: "LoyaltteSDK", resources: [.process("PrivacyInfo.xcprivacy")]),
        .testTarget(name: "LoyaltteSDKTests", dependencies: ["LoyaltteSDK"]),
    ]
)
