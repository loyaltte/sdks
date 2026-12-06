#!/usr/bin/env bash
# End-to-end run: WordPress + WooCommerce + MariaDB + a stub of Loyaltte's /v1 API.
#   ./run.sh up     build the zip, start everything, install WordPress + WooCommerce
#   ./run.sh down   remove containers AND volumes
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
here="$(pwd)"
dc() { docker compose -f "$here/docker-compose.yml" "$@"; }
wp() { dc run --rm -T cli wp "$@"; }

case "${1:-up}" in
down)
	dc --profile tools down -v --remove-orphans
	rm -rf "$here/.plugin"
	exit 0
	;;
esac

../bin/build-zip.sh >/dev/null
mkdir -p .plugin/loyaltte-for-woocommerce && find .plugin/loyaltte-for-woocommerce -mindepth 1 -delete && unzip -q ../build/loyaltte-for-woocommerce-*.zip -d .plugin
chmod -R a+rX .plugin
[ "${1:-up}" = "sync" ] && exit 0

dc up -d db wordpress stub
for _ in $(seq 1 60); do
	curl -fsS -o /dev/null http://localhost:8890/wp-login.php 2>/dev/null && break || sleep 2
done

wp core install --url=http://localhost:8890 --title="Kaveri Shop" --admin_user=admin --admin_password=admin-e2e-only --admin_email=admin@example.test --skip-email
wp plugin install woocommerce --version=9.4.3 --activate
wp plugin activate loyaltte-for-woocommerce
wp config set LOYALTTE_API_BASE_URL http://127.0.0.1:8891 --type=constant
wp config set LOYALTTE_APP_URL http://127.0.0.1:8891 --type=constant
wp option update woocommerce_currency INR
wp option update woocommerce_onboarding_profile '{"skipped":true}' --format=json
wp option update woocommerce_coming_soon no
wp rewrite structure '/%postname%/' --hard
wp plugin list --format=table
