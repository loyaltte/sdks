#!/bin/sh
# Generates LoyaltteSample.xcodeproj from project.yml (needs XcodeGen: brew install xcodegen).
set -e
cd "$(dirname "$0")"
command -v xcodegen >/dev/null || { echo "install XcodeGen first: brew install xcodegen"; exit 1; }
xcodegen generate
echo "open LoyaltteSample.xcodeproj, or run ./run-simulator.sh"
