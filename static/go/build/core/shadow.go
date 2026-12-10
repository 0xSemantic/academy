package core

import (
	"go/ast"
	"go/parser"
	"go/token"
	"sort"
)

var builtinNames = map[string]bool{
	"append": true, "cap": true, "clear": true, "close": true, "complex": true, "copy": true, "delete": true,
	"imag": true, "len": true, "make": true, "max": true, "min": true, "new": true, "panic": true,
	"print": true, "println": true, "real": true, "recover": true,
}

// RenameShadowedBuiltins works around a yaegi crash on package-level consts
// and vars named like a builtin (for example `const max = 100`). Such a
// declaration shadows the builtin in the whole package, so renaming every
// use of that identifier in every file (except selectors, struct field names
// and composite-literal keys) keeps the meaning. Same-length edits keep
// positions stable apart from the added suffix.
func RenameShadowedBuiltins(files map[string]string) map[string]string {
	fset := token.NewFileSet()
	parsed := map[string]*ast.File{}
	shadow := map[string]bool{}
	for name, src := range files {
		f, err := parser.ParseFile(fset, name, src, parser.SkipObjectResolution)
		if err != nil {
			return files
		}
		parsed[name] = f
		for _, d := range f.Decls {
			if g, ok := d.(*ast.GenDecl); ok && (g.Tok == token.CONST || g.Tok == token.VAR) {
				for _, sp := range g.Specs {
					for _, id := range sp.(*ast.ValueSpec).Names {
						if builtinNames[id.Name] {
							shadow[id.Name] = true
						}
					}
				}
			}
		}
	}
	if len(shadow) == 0 {
		return files
	}
	out := map[string]string{}
	for name, src := range files {
		f := parsed[name]
		skip := map[*ast.Ident]bool{}
		ast.Inspect(f, func(n ast.Node) bool {
			switch n := n.(type) {
			case *ast.SelectorExpr:
				skip[n.Sel] = true
			case *ast.Field:
				for _, id := range n.Names {
					skip[id] = true // struct fields and interface methods keep their names
				}
			case *ast.KeyValueExpr:
				if id, ok := n.Key.(*ast.Ident); ok {
					skip[id] = true
				}
			}
			return true
		})
		// Params and results are *ast.Field too, but they are locals: rename them like any other use.
		ast.Inspect(f, func(n ast.Node) bool {
			if ft, ok := n.(*ast.FuncType); ok {
				for _, fl := range []*ast.FieldList{ft.TypeParams, ft.Params, ft.Results} {
					if fl == nil {
						continue
					}
					for _, fd := range fl.List {
						for _, id := range fd.Names {
							delete(skip, id)
						}
					}
				}
			}
			return true
		})
		var offs []int
		ast.Inspect(f, func(n ast.Node) bool {
			if id, ok := n.(*ast.Ident); ok && shadow[id.Name] && !skip[id] {
				offs = append(offs, fset.Position(id.End()).Offset)
			}
			return true
		})
		sort.Sort(sort.Reverse(sort.IntSlice(offs)))
		for _, o := range offs {
			src = src[:o] + "_" + src[o:]
		}
		out[name] = src
	}
	return out
}
