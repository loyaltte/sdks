// swift-tools-version:5.9
import PackageDescription

// Not published: type-checks the Swift samples the developer portal shows, against the real SDK, for iOS.
//   xcodebuild -scheme PortalSamples -destination 'generic/platform=iOS Simulator' build
let package = Package(
    name: "PortalSamples",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [.library(name: "PortalSamples", targets: ["PortalSamples"])],
    dependencies: [.package(path: "../../../sdk-ios")],
    targets: [
        .target(name: "PortalSamples", dependencies: [.product(name: "LoyaltteSDK", package: "sdk-ios")], path: "Sources")
    ]
)
