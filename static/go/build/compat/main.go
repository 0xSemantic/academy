// Native compatibility test: runs every bank Go item through core (yaegi) and
// compares with native `go run` results in native.json.
// Usage: go run ./compat            (all items, writes results.json)
//        go run ./compat one <id>    (single item, prints Result JSON)
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	osexec "os/exec"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"gowasm/core"
)

type Item struct {
	ID, Kind, Bank, Hash, Code, Harness string
}

type Native struct{ A, B core.Result }

var passRe = regexp.MustCompile(`(?m)^\s*(PASS|FAIL)\s`)

func load() ([]Item, map[string]Native) {
	var items []Item
	b, _ := os.ReadFile("corpus.json")
	json.Unmarshal(b, &items)
	nat := map[string]Native{}
	b, _ = os.ReadFile("native.json")
	json.Unmarshal(b, &nat)
	return items, nat
}

func runItem(it Item) core.Result {
	if it.Kind == "question" {
		return core.Test(it.Code, it.Harness)
	}
	return core.Run(it.Code)
}

func verdict(it Item, n Native, r core.Result) (bool, string) {
	if it.Kind == "question" {
		m := passRe.FindAllStringSubmatch(r.Stdout, -1)
		nm := passRe.FindAllStringSubmatch(n.A.Stdout, -1)
		fails := 0
		for _, x := range m {
			if x[1] == "FAIL" {
				fails++
			}
		}
		if fails == 0 && len(m) == len(nm) && len(m) > 0 {
			return true, ""
		}
		return false, fmt.Sprintf("%d/%d PASS lines; stderr: %s; stdout: %s", len(m)-fails, len(nm), trunc(r.Stderr), trunc(r.Stdout))
	}
	nativeOK := n.A.Code == 0
	if !nativeOK {
		if r.Code != 0 {
			return true, ""
		}
		return false, "native fails (" + trunc(n.A.Stderr) + ") but yaegi exit 0"
	}
	if r.Code != 0 {
		return false, fmt.Sprintf("exit %d: %s", r.Code, trunc(r.Stderr))
	}
	if n.A.Stdout != n.B.Stdout { // nondeterministic program
		return true, ""
	}
	if r.Stdout == n.A.Stdout {
		return true, ""
	}
	return false, "stdout differs:\n--- go run\n" + trunc(n.A.Stdout) + "\n--- yaegi\n" + trunc(r.Stdout)
}

func trunc(s string) string {
	if len(s) > 600 {
		return s[:600] + "..."
	}
	return s
}

func main() {
	items, nat := load()
	if len(os.Args) == 3 && os.Args[1] == "one" {
		for _, it := range items {
			if it.ID == os.Args[2] {
				json.NewEncoder(os.Stdout).Encode(runItem(it))
				return
			}
		}
		os.Exit(9)
	}
	self, _ := os.Executable()
	type rec struct {
		ID, Kind, Bank, Hash, Why string
		OK                        bool
	}
	out := make([]rec, len(items))
	var wg sync.WaitGroup
	sem := make(chan struct{}, 12)
	for k, it := range items {
		wg.Add(1)
		go func() {
			defer wg.Done()
			sem <- struct{}{}
			defer func() { <-sem }()
			ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
			defer cancel()
			cmd := osexec.CommandContext(ctx, self, "one", it.ID)
			var so, se bytes.Buffer
			cmd.Stdout, cmd.Stderr = &so, &se
			err := cmd.Run()
			var r core.Result
			ok, why := false, ""
			if ctx.Err() != nil {
				why = "timeout 10s"
			} else if json.Unmarshal(so.Bytes(), &r) != nil {
				why = fmt.Sprintf("runner crashed (%v): %s", err, trunc(se.String()))
			} else {
				ok, why = verdict(it, nat[it.ID], r)
			}
			out[k] = rec{it.ID, it.Kind, it.Bank, it.Hash, why, ok}
		}()
	}
	wg.Wait()
	cnt := map[string][2]int{}
	for _, r := range out {
		c := cnt[r.Kind]
		c[1]++
		if r.OK {
			c[0]++
		}
		cnt[r.Kind] = c
	}
	keys := []string{}
	for k := range cnt {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		fmt.Printf("%s: %d/%d pass\n", k, cnt[k][0], cnt[k][1])
	}
	b, _ := json.MarshalIndent(out, "", " ")
	os.WriteFile("results.json", b, 0o644)
	_ = strings.TrimSpace
}
