//go:build (ios || darwin) && cgo

package main

import "C"
import (
	"os"
)

//export Rtx5StartMobileBridge
func Rtx5StartMobileBridge(cDataDir *C.char) {
	dir := ""
	if cDataDir != nil {
		dir = C.GoString(cDataDir)
	}
	if dir == "" {
		if home, err := os.UserHomeDir(); err == nil && home != "" {
			dir = home + "/Documents"
		} else {
			dir = os.TempDir()
		}
	}
	startMobileBridge(dir)
}
