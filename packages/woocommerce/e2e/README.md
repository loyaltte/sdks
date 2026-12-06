# End-to-end run

Throwaway WordPress + WooCommerce + MariaDB (docker compose project `loyaltte-woo-e2e`, ports 8890 and 3390)
and a stub of Loyaltte's `/v1` API (`stub/router.php`) that records requests and enforces Idempotency-Key rules.

    ./run.sh up      # builds the zip, starts everything, installs WordPress + WooCommerce 9.4.3
    ./run.sh sync    # rebuild the zip into the running site after a code change
    ./walk.sh        # configure via the settings page, orders, refunds, retries, backfill, screenshots
    ./run.sh down    # remove containers, volumes and the unpacked plugin

Screenshots land in `<repo>/.shots/` (not committed). Needs Docker, Node and Playwright from `apps/web`.
