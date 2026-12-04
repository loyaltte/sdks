// swift-tools-version: 5.9
import PackageDescription

// The plugin bridges to the Loyaltte iOS core, which is released from github.com/loyaltte/sdks (git tag v1.x, built by
// SwiftPM from source: no registry account needed). Bump `from:` when a newer core is needed.
let package = Package(
    name: "loyaltte_sdk",
    platforms: [
        .iOS("15.0")
    ],
    products: [
        .library(name: "loyaltte-sdk", targets: ["loyaltte_sdk"])
    ],
    dependencies: [
        .package(name: "FlutterFramework", path: "../FlutterFramework"),
        .package(url: "https://github.com/loyaltte/sdks.git", from: "1.0.0"),
    ],
    targets: [
        .target(
            name: "loyaltte_sdk",
            dependencies: [
                .product(name: "FlutterFramework", package: "FlutterFramework"),
                .product(name: "LoyaltteSDK", package: "sdks"),
            ],
            resources: [
                .process("PrivacyInfo.xcprivacy")
            ]
        )
    ]
)
