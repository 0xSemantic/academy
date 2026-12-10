#!/usr/bin/env bash
# Rebuild static/go/yaegi.wasm (and wasm_exec.js) from these sources. See ../BUILD.md.
# Needs Go 1.26+ and network access to proxy.golang.org (first run only).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
OUT="$(cd "$HERE/.." && pwd)"
WORK="${WORK:-$(mktemp -d)}"
echo "work dir: $WORK"

# 1. Fresh copy of this folder's Go module.
rm -rf "$WORK/src"; mkdir -p "$WORK/src"
cp -r "$HERE/go.mod" "$HERE/go.sum" "$HERE/core" "$HERE/wasm" "$HERE/compat" "$HERE/select_stdlib.py" "$WORK/src/"

# 2. Pristine yaegi v0.16.3 from the module cache, then the Semantic Academy patch.
(cd "$WORK/src" && GOFLAGS=-mod=mod go mod download github.com/traefik/yaegi@v0.16.3)
YSRC="$(cd "$WORK/src" && go env GOMODCACHE)/github.com/traefik/yaegi@v0.16.3"
cp -r "$YSRC" "$WORK/src/yaegi"; chmod -R u+w "$WORK/src/yaegi"
(cd "$WORK/src/yaegi" && patch -p2 --quiet < "$HERE/yaegi-academy.patch")

# 3. Keep only the allowlisted stdlib symbol tables (edit ALLOW0 in select_stdlib.py to change).
python3 "$WORK/src/select_stdlib.py"

# 4. Build the WebAssembly binary and copy the matching wasm_exec.js.
(cd "$WORK/src" && GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" -o "$OUT/yaegi.wasm" ./wasm)
cp "$(go env GOROOT)/lib/wasm/wasm_exec.js" "$OUT/wasm_exec.js"
SIZE=$(stat -c %s "$OUT/yaegi.wasm" 2>/dev/null || stat -f %z "$OUT/yaegi.wasm")
echo "yaegi.wasm: $SIZE bytes raw, $(gzip -9 -c "$OUT/yaegi.wasm" | wc -c | tr -d ' ') gzipped"
sed -i.bak -E "s/const WASM_BYTES = [0-9]+;/const WASM_BYTES = $SIZE;/" "$OUT/gorunner.js" && rm -f "$OUT/gorunner.js.bak"
echo "updated WASM_BYTES in gorunner.js"
echo "native compat test module: $WORK/src (see BUILD.md, 'Compatibility test')"
