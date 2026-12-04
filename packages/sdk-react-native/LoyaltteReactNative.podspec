require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# The iOS half of @loyaltte/sdk-react-native: an Objective-C++ TurboModule and a Swift bridge over the LoyaltteSDK pod.
#
# LoyaltteSDK is not on the CocoaPods trunk yet, so the app's Podfile points at the public repository (see README):
#   pod 'LoyaltteSDK', :git => 'https://github.com/loyaltte/sdks.git', :tag => 'v1.1.0'
Pod::Spec.new do |s|
  s.name         = "LoyaltteReactNative"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = package["homepage"]
  s.license      = package["license"]
  s.authors      = { "Loyaltte" => "dev@loyaltte.com" }

  s.platforms    = { :ios => "15.1" }
  s.swift_version = "5.9"
  s.source       = { :git => "https://github.com/loyaltte/sdks.git", :tag => "react-native-v#{s.version}" }

  s.source_files  = "ios/*.{h,m,mm,swift}"
  s.exclude_files = "ios/Package.swift"
  s.private_header_files = "ios/LoyaltteModule.h"

  s.dependency "LoyaltteSDK", "~> 1.1"
  # React-Core, the codegen'd spec headers and the New Architecture build flags
  install_modules_dependencies(s)
end
