#!/usr/bin/env bash
# Builds build/loyaltte-for-woocommerce-<version>.zip: the plugin, the bundled SDK, no tests, no dev tools.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
version="$(grep -m1 '^ \* Version:' "$here/loyaltte-for-woocommerce.php" | sed 's/.*Version:[[:space:]]*//')"
stage="$here/build/stage/loyaltte-for-woocommerce"
zip_path="$here/build/loyaltte-for-woocommerce-$version.zip"

"$here/bin/vendor-sdk.sh" >/dev/null

rm -rf "$here/build"
mkdir -p "$stage"

cp "$here/loyaltte-for-woocommerce.php" "$here/uninstall.php" "$here/readme.txt" "$here/LICENSE" "$stage"/
cp -R "$here/includes" "$here/assets" "$here/lib" "$stage"/
[ -d "$here/languages" ] && cp -R "$here/languages" "$stage"/
cp "$here/../sdk-php/LICENSE" "$stage/lib/sdk/LICENSE-SDK-MIT"

# Nothing else ships: no tests, composer files, phpcs/phpunit config, bin, e2e, and no .wordpress-org
# (listing banners, icons and screenshots go to the WordPress.org SVN /assets folder, not into the plugin).
(cd "$here/build/stage" && zip -qr "$zip_path" loyaltte-for-woocommerce -x '*.DS_Store')
rm -rf "$here/build/stage"
if unzip -l "$zip_path" | grep -q '\.wordpress-org'; then echo "the zip must not contain .wordpress-org" >&2; exit 1; fi
echo "$zip_path"
unzip -l "$zip_path" | tail -1
