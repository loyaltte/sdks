#
# CocoaPods spec for the Flutter plugin. It bridges to the Loyaltte iOS core, the pod `LoyaltteSDK`, which is not on the
# CocoaPods trunk (no account yet): the app's Podfile points that pod at github.com/loyaltte/sdks, see the README:
#
#   pod 'LoyaltteSDK', :git => 'https://github.com/loyaltte/sdks.git', :tag => 'v1.1.1'
#
Pod::Spec.new do |s|
  s.name             = 'loyaltte_sdk'
  s.version          = '0.1.0'
  s.summary          = 'Loyaltte for Flutter: a thin bridge over the native Android and iOS SDKs.'
  s.description      = <<-DESC
A thin Flutter bridge over the Loyaltte iOS core: offline event queue, verified sign-in, push receipts, inbox and member card.
                       DESC
  s.homepage         = 'https://developers.loyaltte.com'
  s.license          = { :type => 'MIT', :file => '../LICENSE' }
  s.author           = { 'Loyaltte' => 'dev@loyaltte.com' }
  s.source           = { :path => '.' }
  s.source_files     = 'loyaltte_sdk/Sources/loyaltte_sdk/**/*.swift'
  s.dependency 'Flutter'
  s.dependency 'LoyaltteSDK'
  s.platform = :ios, '15.0'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES', 'EXCLUDED_ARCHS[sdk=iphonesimulator*]' => 'i386' }
  s.swift_version = '5.9'
  s.resource_bundles = { 'loyaltte_sdk_privacy' => ['loyaltte_sdk/Sources/loyaltte_sdk/PrivacyInfo.xcprivacy'] }
end
