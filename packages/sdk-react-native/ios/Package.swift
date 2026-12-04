// swift-tools-version:5.9
import PackageDescription

// DEVELOPMENT manifest only: it builds and tests the bridge's Swift logic (LoyaltteRNBridge.swift) against the real
// LoyaltteSDK, without React Native. Apps never use it: they get this code through ../LoyaltteReactNative.podspec.
// Run: swift test (from this folder).
let package = Package(
    name: "LoyaltteReactNativeBridge",
    platforms: [.iOS(.v15), .macOS(.v12)],
    products: [.library(name: "LoyaltteReactNativeBridge", targets: ["LoyaltteReactNativeBridge"])],
    dependencies: [.package(name: "LoyaltteSDK", path: "../../sdk-ios")],
    targets: [
        .target(
            name: "LoyaltteReactNativeBridge",
            dependencies: [.product(name: "LoyaltteSDK", package: "LoyaltteSDK")],
            path: ".",
            exclude: ["LoyaltteModule.h", "LoyaltteModule.mm", "Tests", "Package.swift", ".build"],
            sources: ["LoyaltteRNBridge.swift"]
        ),
        .testTarget(name: "LoyaltteReactNativeBridgeTests", dependencies: ["LoyaltteReactNativeBridge"], path: "Tests"),
    ]
)
