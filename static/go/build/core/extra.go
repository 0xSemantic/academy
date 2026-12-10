package core

import (
	"crypto/hkdf"
	"crypto/pbkdf2"
	"crypto/sha3"
	"hash"
	"reflect"
)

// Extra holds symbols for packages newer than yaegi's go1.22 stdlib tables.
// Generic functions are exposed instantiated with hash.Hash, which matches
// sha256.New, sha512.New, sha1.New and md5.New.
var Extra = map[string]map[string]reflect.Value{
	"crypto/pbkdf2/pbkdf2": {
		"Key": reflect.ValueOf(pbkdf2.Key[hash.Hash]),
	},
	"crypto/hkdf/hkdf": {
		"Key":     reflect.ValueOf(hkdf.Key[hash.Hash]),
		"Extract": reflect.ValueOf(hkdf.Extract[hash.Hash]),
		"Expand":  reflect.ValueOf(hkdf.Expand[hash.Hash]),
	},
	"crypto/sha3/sha3": {
		"New224":       reflect.ValueOf(sha3.New224),
		"New256":       reflect.ValueOf(sha3.New256),
		"New384":       reflect.ValueOf(sha3.New384),
		"New512":       reflect.ValueOf(sha3.New512),
		"NewSHAKE128":  reflect.ValueOf(sha3.NewSHAKE128),
		"NewSHAKE256":  reflect.ValueOf(sha3.NewSHAKE256),
		"NewCSHAKE128": reflect.ValueOf(sha3.NewCSHAKE128),
		"NewCSHAKE256": reflect.ValueOf(sha3.NewCSHAKE256),
		"Sum224":       reflect.ValueOf(sha3.Sum224),
		"Sum256":       reflect.ValueOf(sha3.Sum256),
		"Sum384":       reflect.ValueOf(sha3.Sum384),
		"Sum512":       reflect.ValueOf(sha3.Sum512),
		"SumSHAKE128":  reflect.ValueOf(sha3.SumSHAKE128),
		"SumSHAKE256":  reflect.ValueOf(sha3.SumSHAKE256),
		"SHA3":         reflect.ValueOf((*sha3.SHA3)(nil)),
		"SHAKE":        reflect.ValueOf((*sha3.SHAKE)(nil)),
	},
}
