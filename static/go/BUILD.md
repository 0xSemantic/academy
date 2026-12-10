# Go runner (in the browser): how it is built

`gorunner.js` runs Go programs with **yaegi** (github.com/traefik/yaegi v0.16.3), a Go interpreter written in Go,
compiled to WebAssembly (`yaegi.wasm`) and executed in a Web Worker (`goworker.js`). No server is involved, so it
works on GitHub Pages.

| File | Role |
|---|---|
| `gorunner.js` | Page side. `window.GoRunner = { ready, run, test, compat, knownIssue }`. Lazy download with progress, 10 s limit, kills and recreates the worker |
| `goworker.js` | Worker side. Loads `wasm_exec.js`, starts `yaegi.wasm`, captures fd 1 / fd 2 output, streams it back |
| `yaegi.wasm` | The interpreter (built by `build/build.sh`) |
| `wasm_exec.js` | Go's JS glue. Must come from the same Go version that built `yaegi.wasm` |
| `compat.json` | Lesson snippets and questions that do not match `go run` in the interpreter (for a UI note) |
| `build/` | Everything needed to rebuild: Go sources, the yaegi patch, scripts |

## Rebuild

Needs Go 1.26 (any 1.22+ should work, but the patch and stdlib tables were tested with 1.26) and network access to
proxy.golang.org the first time.

```sh
cd static/go/build
./build.sh            # writes ../yaegi.wasm and ../wasm_exec.js, updates WASM_BYTES in ../gorunner.js
```

What `build.sh` does:

1. Copies the module in `build/` (`core/`, `wasm/`, `compat/`, `go.mod`, `go.sum`) to a temp dir.
2. Downloads pristine yaegi v0.16.3 from the module cache and applies `yaegi-academy.patch` (go.mod has
   `replace github.com/traefik/yaegi => ./yaegi`).
3. Runs `select_stdlib.py`: stdlib symbol tables for packages that are not in its allowlist get the build tag
   `academyfull`, so they are not linked. This takes the binary from about 40 MB to about 21.9 MB (4.8 MB gzipped).
4. Builds with `GOOS=js GOARCH=wasm go build -trimpath -ldflags="-s -w" ./wasm` and copies `wasm_exec.js` from
   `$(go env GOROOT)/lib/wasm/`.

Upgrading Go: rebuild, which refreshes `wasm_exec.js`. Never mix a `yaegi.wasm` and a `wasm_exec.js` from different
Go versions.

Adding a standard library package: add it to `ALLOW0` in `select_stdlib.py` and rebuild. Packages newer than Go
1.22 (yaegi's symbol tables stop there) go in `build/core/extra.go` by hand (see `crypto/pbkdf2`). `net/http` is
deliberately not linked (it adds about 6.5 MB); `core/http_shim.go` exposes a small subset (Header, Cookie,
SameSite, ParseTime, StatusText, CanonicalHeaderKey, status and method constants).

## What the patch changes in yaegi

All changes are marked `Semantic Academy` in the source.

- `min` and `max` builtins (Go 1.21), including untyped constants and mixed typed/untyped arguments.
- Parallel assignment fix: `a, b = append(a, x), n+1` and `x, y := []T{}, 5` dropped the other values
  (a single-pair shortcut set the whole statement to no-op).
- Bool results stored into interface slots (`return err == nil, true` from a func returning `(any, any)`) panicked.
- Generic type inference rewritten: binds type parameters by name, handles variadic parameters
  (`cmp.Or`), untyped constant arguments and core types (`S ~[]E` gives `E`), so `slices.Clone/Equal/...` work.
- `slices`: Sort, SortFunc, SortStableFunc, IsSorted(Func), Min/Max(Func), BinarySearch(Func) (sorting delegates to
  the compiled `sort` package, the same pdqsort as Go), plus Go 1.23 helpers All, Values, Backward, Collect,
  AppendSeq, Sorted, SortedFunc, Repeat. `maps`: Keys, Values, All, Collect, Insert; `maps.Clone` really copies.
- Builtin `print` / `println` write to stderr, as in Go.
- `net/http` composed-interface wrapper moved behind the `academyfull` tag.
- Shift result frame slot retyped when a comparison gives it another type (`u64 >= 1<<s`).
- `for _, in := range xs` where the loop variable is a channel was compiled as a channel range.
- `[]any{nil}` no longer clears the untyped flag of the shared `nil` type (broke `append(s, nil)` elsewhere).
- `*p` on a pointer value and indexing named slice types (`type H []T`) in type resolution.
- Interface compared with a concrete value (`shapes[0] == Rect{2, 3}`) compares the dynamic value.
- A builtin call inside a multi-value `return x, len(s)` wrote to result slot 0.

`core/pre.go` also rewrites `for k := range maps.Keys(m)` style loops (maps.Keys / Values / All, slices.All /
Values) into plain ranges, because yaegi cannot range over functions. Line numbers are preserved.
`core/shadow.go` renames package-level consts and vars named like a builtin (`const max = 100`), which crash
yaegi. `wasm/main.go` embeds `time/tzdata` so `time.LoadLocation` works in the browser.

## The runner contract (matches training-ground/runner.py)

- `run(code)`: `code` must contain `func main(`; otherwise the same message as `exec_go` is returned with code 1.
- `test(code, harness)`: two files, `solution.go` and `harness.go`, interpreted as one `package main` (like
  `run_go`, which writes both files and runs `go run .`). The caller parses PASS / FAIL lines from stdout.
- Result `{stdout, stderr, code}`: 0 ok; 1 compile error; 2 panic; n for `os.Exit(n)`; -1 timeout or runtime failure.
- Output per stream is capped at 1 MiB. `opts.onOutput(fd, text)` streams output while the program runs.
- Default limit 10 s (`GoRunner.timeoutMs`). On timeout the worker is terminated; the next call starts a fresh one
  from the already compiled module (about 0.1 s). A panic inside a goroutine is fatal in Go and stops the runtime;
  the runner reports it and restarts on the next call.

## Compatibility test

Tooling lives in `build/compat-tools/` and runs from a module directory prepared by `build.sh` (set `WORK=dir` to keep it):

```sh
WORK=/tmp/gowasm ./build.sh
cd /tmp/gowasm/src && cp -r <academy>/static/go/build/compat-tools/* .
python3 extract.py            # corpus.json: every Go question (solution + harness) and every runnable lesson snippet
python3 native.py             # native.json: `go run` reference output (each item twice, to spot nondeterminism)
go build -o compat.bin ./compat && ./compat.bin     # native yaegi run of the same corpus -> results.json
node nodetest/run.js <academy>/static/go/yaegi.wasm corpus.json native.json all   # the real wasm path -> wasm_results.json
python3 make_compat.py        # -> static/go/compat.json (paths at the top of the scripts)
```

`compat-tools/browser-test.html` + `nodetest/cdp.js` drive headless Chrome through `gorunner.js` (serve a folder
holding `test.html` and a `go/` copy of this directory, then `node nodetest/cdp.js http://127.0.0.1:PORT/test.html`).

Last run (2026-12-06, through the wasm): questions 469/470, lesson snippets 548/556, 1017/1026 overall (99.1%).
Median run time 14 ms per program after a first load of about 0.1 s.

A question passes when the interpreter prints the same number of PASS lines as `go run` and no FAIL. A snippet passes
when its stdout equals `go run` (or `go run` itself varies between runs and one native run matches), or when both
fail to compile / exit non-zero.
