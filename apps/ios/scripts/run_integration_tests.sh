#!/bin/sh
# Runs the MyBrainKit suite including the real-backend contract tests (IntegrationTests): builds
# and starts apps/server-rs on a throwaway SQLite DB with personal-mode + MCP tokens generated for
# this run, then runs `swift test` against it. Works on macOS and Linux (Swift 5.9+ toolchain).
#
#   sh apps/ios/scripts/run_integration_tests.sh
set -eu
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
WORK=$(mktemp -d)
PORT=${MYBRAIN_IT_PORT:-18787}
TOKEN=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))' 2>/dev/null || od -An -tx1 -N24 /dev/urandom | tr -d ' \n')
MCP_TOKEN=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(24).toString("hex"))' 2>/dev/null || od -An -tx1 -N24 /dev/urandom | tr -d ' \n')

cargo build --quiet --manifest-path "$ROOT/apps/server-rs/Cargo.toml"
PORT=$PORT DATABASE_URL="file:$WORK/it.db" IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN="$TOKEN" \
  MYBRAIN_MCP_ENABLED=true MYBRAIN_MCP_TOKEN="$MCP_TOKEN" \
  "$ROOT/apps/server-rs/target/debug/ideamap-server" > "$WORK/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true; rm -rf "$WORK"' EXIT INT TERM

i=0
until curl -sf "http://localhost:$PORT/v1/healthz" > /dev/null; do
  i=$((i + 1)); [ $i -gt 50 ] && { echo "server did not start"; cat "$WORK/server.log"; exit 1; }
  sleep 0.2
done

cd "$ROOT/apps/ios/MyBrainKit"
MYBRAIN_IT_BASE_URL="http://localhost:$PORT" MYBRAIN_IT_TOKEN="$TOKEN" MYBRAIN_IT_MCP_TOKEN="$MCP_TOKEN" swift test "$@"
