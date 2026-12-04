# region install
# Not on the npm registry yet: install it from the public repository at a release tag. npm cannot install a
# sub-folder of a git repository, so pack it once and install the tarball.
git clone --branch react-native-v0.2.0 --depth 1 https://github.com/loyaltte/sdks.git loyaltte-sdks
(cd loyaltte-sdks/packages/sdk-react-native && npm pack --pack-destination ../../..)
npm install ./loyaltte-sdk-react-native-0.2.0.tgz
# endregion
