#!/bin/sh
# Builds the sample, installs it on the booted simulator and launches it against the contract mock (port 4012).
#   packages/sdk-ios/Sample/run-simulator.sh            # then:  xcrun simctl push booted com.loyaltte.sample sample-push.json
set -e
cd "$(dirname "$0")"
./generate.sh >/dev/null
xcodebuild build -project LoyaltteSample.xcodeproj -scheme LoyaltteSample -destination 'generic/platform=iOS Simulator' -derivedDataPath build -quiet
xcrun simctl boot "iPhone 17" 2>/dev/null || true
xcrun simctl install booted build/Build/Products/Debug-iphonesimulator/LoyaltteSample.app
xcrun simctl launch booted com.loyaltte.sample -autodemo
