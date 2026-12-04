// region spm
// In Package.swift. In Xcode: File › Add Package Dependencies, paste the address, rule "Up to Next Major" from 1.0.0.
.package(url: "https://github.com/loyaltte/sdks.git", from: "1.1.0"),
// and in your target:
.product(name: "LoyaltteSDK", package: "sdks"),
// endregion
