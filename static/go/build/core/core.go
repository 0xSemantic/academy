// Package core runs Go source with the yaegi interpreter. It is shared by the
// WebAssembly entry point (../wasm) and the native compatibility test (../compat).
package core

import (
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing/fstest"

	"github.com/traefik/yaegi/interp"
	"github.com/traefik/yaegi/stdlib"
)

// Result mirrors the JS-facing {stdout, stderr, code}.
type Result struct {
	Stdout string `json:"stdout"`
	Stderr string `json:"stderr"`
	Code   int    `json:"code"`
}

const noMain = "Go programs need `package main` and `func main()` to run. Add a main that calls your function and prints the result."

// ProgramFiles returns the files for a full program, or an error text.
func ProgramFiles(src string) (map[string]string, string) {
	if !strings.Contains(src, "func main(") {
		return nil, noMain
	}
	return map[string]string{"main.go": src}, ""
}

// TestFiles combines user code (package main, no main) with a harness
// (package main with func main printing PASS/FAIL lines), exactly like
// runner.py run_go: two files of one package.
func TestFiles(code, harness string) map[string]string {
	return map[string]string{"solution.go": code, "harness.go": harness}
}

// Clean rewrites interpreter paths in messages to the learner's file names.
func Clean(s string) string {
	s = strings.ReplaceAll(s, "./src/main.", "main.")
	return strings.ReplaceAll(s, "src/main/", "")
}

var traceLine = regexp.MustCompile(`(?m)^[^\s]+\.go:\d+:\d+: panic: [^\n]*\(\.\.\.\)\n?`)

// Tidy cleans captured stderr. When the program called os.Exit, the
// interpreter's panic trace for the exit is removed, like a real exit.
func Tidy(stderr string, exited bool) string {
	stderr = Clean(stderr)
	if exited {
		stderr = traceLine.ReplaceAllString(stderr, "")
	}
	return stderr
}

// Exec interprets the files as package main and runs main. stdout and stderr
// are *os.File so that os.Stdout and os.Stderr in the program map to them.
// It returns the exit code, a message to append to stderr (empty on success)
// and whether the program ended through os.Exit. Pass stderr through Tidy.
func Exec(files map[string]string, stdout, stderr *os.File) (code int, msg string, exited bool) {
	fsys := fstest.MapFS{}
	files = RenameShadowedBuiltins(files)
	for name, src := range files {
		fsys["src/main/"+name] = &fstest.MapFile{Data: []byte(Preprocess(src))}
	}
	i := interp.New(interp.Options{
		GoPath:               "/",
		SourcecodeFilesystem: fsys,
		Stdin:                strings.NewReader(""),
		Stdout:               stdout,
		Stderr:               stderr,
		Args:                 []string{"main"},
		Env:                  []string{},
	})
	defer func() {
		if r := recover(); r != nil {
			code, msg, exited = finish(fmt.Errorf("panic: %v", r))
		}
	}()
	if err := i.Use(stdlib.Symbols); err != nil {
		return 1, err.Error(), false
	}
	if err := i.Use(Extra); err != nil {
		return 1, err.Error(), false
	}
	_, err := i.EvalPath("./src/main")
	return finish(err)
}

func finish(err error) (int, string, bool) {
	if err == nil {
		return 0, "", false
	}
	msg := err.Error()
	// os.Exit is restricted in yaegi: it panics with "os.Exit(n)".
	if k := strings.Index(msg, "os.Exit("); k >= 0 {
		var code int
		if _, e := fmt.Sscanf(msg[k:], "os.Exit(%d)", &code); e == nil {
			return code, "", true
		}
	}
	msg = Clean(msg)
	if strings.Contains(msg, "panic") {
		return 2, msg, false
	}
	return 1, msg, false
}
