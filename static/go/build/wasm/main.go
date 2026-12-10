//go:build js && wasm

// Command wasm is the browser entry point of the Semantic Academy Go runner.
// It registers globalThis.__goRunner.exec(mode, code, harness) which returns a
// Promise of {code, msg, exited}. Program output is written to file
// descriptors 1 and 2, which the worker captures through globalThis.fs.
package main

import (
	"os"
	"syscall/js"
	_ "time/tzdata" // time.LoadLocation works without a zoneinfo directory

	"gowasm/core"
)

func main() {
	exec := js.FuncOf(func(this js.Value, args []js.Value) any {
		mode, code, harness := args[0].String(), args[1].String(), ""
		if len(args) > 2 && args[2].Type() == js.TypeString {
			harness = args[2].String()
		}
		return js.Global().Get("Promise").New(js.FuncOf(func(this js.Value, p []js.Value) any {
			resolve := p[0]
			go func() {
				var files map[string]string
				res := map[string]any{"code": 0, "msg": "", "exited": false}
				if mode == "test" {
					files = core.TestFiles(code, harness)
				} else if f, e := core.ProgramFiles(code); e != "" {
					res["code"], res["msg"] = 1, e
					resolve.Invoke(js.ValueOf(res))
					return
				} else {
					files = f
				}
				c, msg, exited := core.Exec(files, os.Stdout, os.Stderr)
				res["code"], res["msg"], res["exited"] = c, msg, exited
				resolve.Invoke(js.ValueOf(res))
			}()
			return nil
		}))
	})
	js.Global().Set("__goRunner", js.ValueOf(map[string]any{"exec": exec, "version": "yaegi-v0.16.3-academy1"}))
	select {}
}
