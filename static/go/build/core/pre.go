package core

import (
	"go/ast"
	"go/parser"
	"go/token"
	"sort"
	"strconv"
)

// Preprocess rewrites source before interpretation to work around yaegi gaps.
// Rewrites keep text on the same lines so error positions still match.
//
// yaegi cannot range over functions (Go 1.23 iterators). The common iterator
// constructors from maps and slices are rewritten to plain ranges:
//
//	for k := range maps.Keys(m)      ->  for k := range (m)
//	for v := range maps.Values(m)    ->  for _, v := range (m)
//	for k, v := range maps.All(m)    ->  for k, v := range (m)
//	for i, v := range slices.All(s)  ->  for i, v := range (s)
//	for v := range slices.Values(s)  ->  for _, v := range (s)
func Preprocess(src string) string {
	fset := token.NewFileSet()
	f, err := parser.ParseFile(fset, "x.go", src, parser.SkipObjectResolution)
	if err != nil {
		return src // let yaegi report the syntax error
	}
	imported := map[string]string{} // local name -> path
	for _, im := range f.Imports {
		p, _ := strconv.Unquote(im.Path.Value)
		name := p
		if im.Name != nil {
			name = im.Name.Name
		}
		imported[name] = p
	}
	type edit struct {
		start, end int
		text       string
	}
	var edits []edit
	off := func(p token.Pos) int { return fset.Position(p).Offset }
	text := func(n ast.Node) string { return src[off(n.Pos()):off(n.End())] }
	ast.Inspect(f, func(n ast.Node) bool {
		rs, ok := n.(*ast.RangeStmt)
		if !ok {
			return true
		}
		call, ok := rs.X.(*ast.CallExpr)
		if !ok || len(call.Args) != 1 || call.Ellipsis.IsValid() {
			return true
		}
		sel, ok := call.Fun.(*ast.SelectorExpr)
		if !ok {
			return true
		}
		pkg, ok := sel.X.(*ast.Ident)
		if !ok {
			return true
		}
		fn := imported[pkg.Name] + "." + sel.Sel.Name
		arg := "(" + text(call.Args[0]) + ")"
		switch fn {
		case "maps.Keys", "maps.All", "slices.All":
			edits = append(edits, edit{off(rs.X.Pos()), off(rs.X.End()), arg})
		case "maps.Values", "slices.Values":
			if rs.Key == nil {
				edits = append(edits, edit{off(rs.X.Pos()), off(rs.X.End()), arg})
			} else if rs.Value == nil {
				edits = append(edits, edit{off(rs.Key.Pos()), off(rs.X.End()),
					"_, " + text(rs.Key) + " " + rs.Tok.String() + " range " + arg})
			}
		}
		return true
	})
	if len(edits) == 0 {
		return src
	}
	sort.Slice(edits, func(i, j int) bool { return edits[i].start < edits[j].start })
	out := src
	for i := len(edits) - 1; i >= 0; i-- {
		e := edits[i]
		if i+1 < len(edits) && e.end > edits[i+1].start {
			continue // overlapping (nested) edit: skip the outer one
		}
		out = out[:e.start] + e.text + out[e.end:]
	}
	return out
}
