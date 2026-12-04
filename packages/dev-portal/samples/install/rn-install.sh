# region install
# Not on the npm registry yet: install it from a checkout of the public repository at a release tag.
git clone --branch react-native-v0.1.0 --depth 1 https://github.com/loyaltte/sdks.git loyaltte-sdks
npm install ./loyaltte-sdks/packages/sdk-react-native
# endregion
