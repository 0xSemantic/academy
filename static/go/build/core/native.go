//go:build !js

package core

import (
	"os"
	"strings"
)

// Run and Test are the native equivalents of the browser API, used by the
// compatibility test. Output goes through temp files so os.Stdout writes in
// the program are captured in order.
func Run(src string) Result {
	files, e := ProgramFiles(src)
	if e != "" {
		return Result{Stderr: e, Code: 1}
	}
	return runFiles(files)
}

func Test(code, harness string) Result { return runFiles(TestFiles(code, harness)) }

func runFiles(files map[string]string) Result {
	out, _ := os.CreateTemp("", "yo")
	errf, _ := os.CreateTemp("", "ye")
	defer os.Remove(out.Name())
	defer os.Remove(errf.Name())
	code, msg, exited := Exec(files, out, errf)
	o, _ := os.ReadFile(out.Name())
	e, _ := os.ReadFile(errf.Name())
	r := Result{Stdout: string(o), Stderr: Tidy(string(e), exited), Code: code}
	if msg != "" {
		if r.Stderr != "" && !strings.HasSuffix(r.Stderr, "\n") {
			r.Stderr += "\n"
		}
		r.Stderr += Clean(msg) + "\n"
	}
	return r
}
