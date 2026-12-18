#!/bin/sh
set -eu

root=$(cd "$(dirname "$0")/.." && pwd)
out="$root/.verify"
log="$out/smoke-server.log"
db="$out/smoke-server.db"
port="${SMOKE_PORT:-18787}"
base="http://127.0.0.1:$port"

mkdir -p "$out"
rm -f "$db" "$db-wal" "$db-shm"
cargo build --quiet --manifest-path "$root/apps/server-rs/Cargo.toml"

token=$(node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))')
PORT="$port" DATABASE_URL="file:$db" IDEAMAP_AUTH_PERSONAL_MODE=true IDEAMAP_LOCAL_API_TOKEN="$token" \
  "$root/apps/server-rs/target/debug/ideamap-server" >"$log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT INT TERM

fail() {
  echo "smoke-server: $1 (server log: .verify/smoke-server.log)" >&2
  exit 1
}

tries=0
until curl -sf "$base/v1/healthz" >/dev/null 2>&1; do
  kill -0 "$pid" 2>/dev/null || fail "the API exited before answering /v1/healthz"
  tries=$((tries + 1))
  [ "$tries" -lt 60 ] || fail "/v1/healthz did not answer within 60 s"
  sleep 1
done

status=$(curl -s -o /dev/null -w '%{http_code}' -H "Authorization: Bearer $token" "$base/v1/maps")
[ "$status" = 200 ] || fail "GET /v1/maps with the token returned $status, expected 200"

status=$(curl -s -o /dev/null -w '%{http_code}' "$base/v1/maps")
[ "$status" = 401 ] || fail "GET /v1/maps without a token returned $status, expected 401"

echo "smoke-server: OK (healthz, authorised and unauthorised /v1/maps on port $port)"
