#!/bin/sh
# Runs the iOS SDK's tests: swift test (macOS host) and xcodebuild test (iOS simulator), against the contract mock.
#   packages/sdk-ios/scripts/test.sh [simulator name, default "iPhone 17"]
set -e
here="$(cd "$(dirname "$0")/.." && pwd)"
repo="$(cd "$here/../.." && pwd)"
port="${LOYALTTE_MOCK_PORT:-4012}"
sim="${1:-iPhone 17}"

started=""
if ! curl -fs "http://127.0.0.1:$port/__mock/state" >/dev/null 2>&1; then
  node "$repo/packages/sdk-spec/mock/server.mjs" --port "$port" >/dev/null 2>&1 &
  started=$!
  trap '[ -n "$started" ] && kill "$started" 2>/dev/null' EXIT
  sleep 1
fi
export LOYALTTE_MOCK_URL="http://127.0.0.1:$port" LOYALTTE_REQUIRE_MOCK=1

cd "$here"
echo "== swift test"
swift test
echo "== xcodebuild test ($sim)"
TEST_RUNNER_LOYALTTE_MOCK_URL="$LOYALTTE_MOCK_URL" TEST_RUNNER_LOYALTTE_REQUIRE_MOCK=1 \
  xcodebuild test -scheme LoyaltteSDK -destination "platform=iOS Simulator,name=$sim" -derivedDataPath "$here/.build/xcode" -quiet
echo "OK"
