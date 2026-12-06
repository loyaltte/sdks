# region backfill
bin/magento loyaltte:sync-orders --since=2026-12-01 --dry-run
bin/magento loyaltte:sync-orders --since=2026-12-01 --limit=500
# endregion
