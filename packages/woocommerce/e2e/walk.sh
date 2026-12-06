#!/usr/bin/env bash
# Walks the plugin end to end against the stub. Run after ./run.sh up. Exits non-zero on the first failed check.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
here="$(pwd)"
dc() { docker compose -f "$here/docker-compose.yml" "$@"; }
wp() { dc run --rm -T cli wp "$@" 2>&1 | grep -v "^ Container\|^$" || true; }
helper() { wp eval-file /e2e/helper.php "$@"; }
run_jobs() { wp action-scheduler run >/dev/null; }
stub() { dc exec -T wordpress curl -s "http://127.0.0.1:8891$1" ${2:+-X POST}; }
pass=0
check() { # check <description> <command...>
	local d="$1"; shift
	if "$@"; then echo "PASS  $d"; pass=$((pass + 1)); else echo "FAIL  $d"; exit 1; fi
}
requests() { stub /_stub/requests; }
count() { # count <method> <path>: requests so far
	requests | python3 -c "import json,sys; print(sum(1 for r in json.load(sys.stdin) if r['method']=='$1' and r['path']=='$2'))"
}
bill_keys() { requests | python3 -c "import json,sys; print(' '.join(sorted(r['idem_key'] for r in json.load(sys.stdin) if r['path']=='/v1/bills')))"; }
contains() { [[ "$1" == *"$2"* ]]; }

stub /_stub/reset x >/dev/null
helper clean

echo "== configure through the real settings page (Playwright)"
node shots.mjs configure

echo "== order 1: completed -> one bill"
O1=$(helper order 9876543210 asha@example.test completed 50 | tail -1)
run_jobs
M1=$(helper meta "$O1")
echo "$M1"
check "order meta says recorded" contains "$M1" "_loyaltte_bill_status=recorded"
check "points earned 150 (1500.00 goods, shipping excluded)" contains "$M1" "_loyaltte_points_earned=150"
check "one order note about points" contains "$M1" "note: Loyaltte: 150 points earned."
check "one POST /v1/bills" test "$(count POST /v1/bills)" = 1
BODY=$(requests | python3 -c "import json,sys; r=[r for r in json.load(sys.stdin) if r['path']=='/v1/bills'][0]; print(json.dumps(r['body'], sort_keys=True))")
echo "$BODY"
check "amount is a decimal string without shipping" contains "$BODY" '"amount": "1500.00"'
check "customer phone normalised" contains "$BODY" '"phone": "9876543210"'
check "idempotency key is wc-<site>-order-<id>" contains "$(bill_keys)" "-order-$O1"

echo "== status flapping completed -> processing -> completed does not bill again"
helper status "$O1" processing; helper status "$O1" completed; run_jobs
check "still one bill request" test "$(count POST /v1/bills)" = 1

echo "== partial refund -> return"
R1=$(helper refund "$O1" 300 | tail -1)
run_jobs
M1=$(helper meta "$O1")
echo "$M1"
check "return recorded" contains "$M1" "refund $R1 status=recorded"
check "30 points taken back" contains "$M1" "taken_back=30"
check "one POST /v1/returns" test "$(count POST /v1/returns)" = 1
RET=$(requests | python3 -c "import json,sys; r=[r for r in json.load(sys.stdin) if r['path']=='/v1/returns'][0]; print(r['idem_key'], json.dumps(r['body'], sort_keys=True))")
echo "$RET"
check "return key is wc-<site>-refund-<id> and amount 300.00" contains "$RET" "-refund-$R1 {\"amount\": \"300.00\", \"bill_number\": \"$O1\""

echo "== retry on a 503 with Retry-After, then success, same key"
stub "/_stub/fail?n=1&status=503&retry_after=1" x >/dev/null
O2=$(helper order 09123456780 buyer2@example.test completed 0 | tail -1)
run_jobs
M2=$(helper meta "$O2")
check "first attempt left the order retrying" contains "$M2" "_loyaltte_bill_status=retrying"
sleep 2
wp action-scheduler run >/dev/null
M2=$(helper meta "$O2")
check "second attempt recorded it" contains "$M2" "_loyaltte_bill_status=recorded"
KEYS=$(requests | python3 -c "import json,sys; print(sum(1 for r in json.load(sys.stdin) if r['idem_key'] and r['idem_key'].endswith('-order-$O2')))")
check "two requests, one key" test "$KEYS" = 2
check "phone 09123456780 normalised to 9123456780" contains "$(requests)" '"phone":"9123456780"'

echo "== retry button path: a failing order, then Retry now (via the same AJAX action)"
stub /_stub/scopes?list=customers:read x >/dev/null
O3=$(helper order 9000000003 buyer3@example.test completed 0 | tail -1)
run_jobs
M3=$(helper meta "$O3")
check "403 is final: failed with a plain reason" contains "$M3" "The secret key lacks the bills:write permission."
stub /_stub/scopes?list=bills:write,customers:read x >/dev/null
node shots.mjs retry "$O3"
run_jobs
M3=$(helper meta "$O3")
check "Retry now recorded it" contains "$M3" "_loyaltte_bill_status=recorded"

echo "== WP-CLI backfill twice: each bill once on the stub"
O4=$(helper order 9000000004 buyer4@example.test completed 0 | tail -1)
helper reset-meta "$O1"; helper reset-meta "$O2"   # pretend we forgot these two
wp loyaltte sync-orders --dry-run
wp loyaltte sync-orders
run_jobs
wp loyaltte sync-orders
run_jobs
ALL=$(bill_keys)
echo "$ALL"
for o in "$O1" "$O2" "$O3" "$O4"; do
	check "order $o has a Loyaltte bill" contains "$(helper meta "$o")" "_loyaltte_bill_status=recorded"
done
UNIQUE=$(requests | python3 -c "import json,sys; ids={}; [ids.__setitem__(r['body']['bill_number'], r['idem_key']) for r in json.load(sys.stdin) if r['path']=='/v1/bills' and r['body']]; print(len(ids))")
check "four distinct bills known to the stub (replays, not duplicates)" test "$UNIQUE" = 4

echo "== screenshots"
node shots.mjs shots "$O1"
echo "ALL $pass CHECKS PASSED"
