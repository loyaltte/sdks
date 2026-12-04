# CocoaPods spec for the Loyaltte iOS SDK. It lives at the repository root (like Package.swift) because the SDK is
# in packages/sdk-ios of a monorepo and CocoaPods resolves source_files from the root of the tagged checkout.
#
#   pod lib lint LoyaltteSDK.podspec        # validates it locally (no account needed)
#   pod trunk push LoyaltteSDK.podspec      # publishing: needs a CocoaPods trunk account (not done yet)
Pod::Spec.new do |s|
  s.name         = 'LoyaltteSDK'
  s.version      = '1.0.0'
  s.summary      = 'Loyaltte for iOS: events, push, inbox and the member card.'
  s.description  = <<-DESC
    Native core of the Loyaltte SDK: a persisted offline event queue with batching and retry, verified customer
    sign-in (the brand server signs), APNs push with delivery receipts and a notification service extension helper,
    the app inbox and the member card. No third-party dependencies.
  DESC
  s.homepage     = 'https://loyaltte.com'
  s.license      = { :type => 'MIT', :file => 'packages/sdk-ios/LICENSE' }
  s.author       = { 'Loyaltte' => 'dev@loyaltte.com' }
  s.source       = { :git => 'https://github.com/apurvtyagi/loyaltte-sdks.git', :tag => "v#{s.version}" }

  s.platform              = :ios, '15.0'
  s.swift_versions        = ['5.9']
  s.source_files          = 'packages/sdk-ios/Sources/LoyaltteSDK/**/*.swift'
  s.resource_bundles      = { 'LoyaltteSDKPrivacy' => ['packages/sdk-ios/Sources/LoyaltteSDK/PrivacyInfo.xcprivacy'] }
  s.frameworks            = 'Foundation', 'Security', 'UserNotifications', 'Network'
  s.weak_frameworks       = 'UIKit'
  s.static_framework      = false
end
