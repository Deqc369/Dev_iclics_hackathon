#!/bin/sh
# Live smoke flow for the Settings + gift-card round trip.
#
# Proves the whole loop against whatever chain loadEnv() resolves — a local
# devnet (INDEXER_URL in ../.env) or a public network through Demeter
# (DEMETER_API_KEY) — and needs no faucet, so it also works on a real network.
#
# In order: launch Settings (skipped when settings.json already exists), create
# a gift card, pause the protocol, require redeem to FAIL, unpause, require
# redeem to SUCCEED. Any deviation stops the script with a non-zero exit.
#
# Run it from the off-chain component:  just smoke

set -eu

cd "$(dirname "$0")/.."

fail() {
    echo "smoke: $*" >&2
    exit 1
}

TOKEN="smoke-$(date +%s)"

if [ -f settings.json ]; then
    echo "Settings already launched (settings.json exists); reusing it."
else
    echo "Launching the Settings instance…"
    npx tsx src/cli.ts settings-init || fail "settings-init failed"
fi

echo ""
echo "Creating gift card \"$TOKEN\" with 5 ADA…"
if ! CREATE_OUT=$(npx tsx src/cli.ts create "$TOKEN" 5000000); then
    printf '%s\n' "$CREATE_OUT"
    fail "create failed; it needs a funded wallet"
fi
printf '%s\n' "$CREATE_OUT"

# `create` prints "  tx: <64 hex chars>". Keep the hash, not the banner.
TXHASH=$(printf '%s\n' "$CREATE_OUT" |
    sed -n 's/^[[:space:]]*tx:[[:space:]]*\([0-9a-fA-F]\{64\}\)[[:space:]]*$/\1/p' |
    tail -n 1)
[ -n "$TXHASH" ] || fail "could not find the create tx hash in the output above"
echo "Gift card tx: $TXHASH"

echo ""
echo "Pausing the protocol…"
npx tsx src/cli.ts pause || fail "pause failed"

echo ""
echo "Redeeming while paused — this MUST fail…"
if REDEEM_OUT=$(npx tsx src/cli.ts redeem "$TXHASH" 2>&1); then
    printf '%s\n' "$REDEEM_OUT"
    fail "redeem succeeded while pause_protocol = true; the gate is broken"
fi
echo "Rejected while paused, as expected:"
printf '%s\n' "$REDEEM_OUT" | sed 's/^/    /'

echo ""
echo "Unpausing the protocol…"
npx tsx src/cli.ts unpause || fail "unpause failed"

echo ""
echo "Redeeming now — this MUST succeed…"
npx tsx src/cli.ts redeem "$TXHASH" || fail "redeem failed after unpause"

echo ""
echo "smoke: PASS — Settings gate + gift-card round trip verified on the configured chain (tx $TXHASH)."
