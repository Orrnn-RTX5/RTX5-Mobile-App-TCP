//go:build (ios || darwin) && cgo

package main

import "C"
import (
	"os"
)

func resolveIosDataDir(cDataDir *C.char) string {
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
	return dir
}

//export Rtx5StartMobileBridge
func Rtx5StartMobileBridge(cDataDir *C.char) {
	startMobileBridge(resolveIosDataDir(cDataDir))
}

//export Rtx5EnsureMobileBridgeActive
func Rtx5EnsureMobileBridgeActive(cDataDir *C.char) C.int {
	if ensureMobileBridgeActive(resolveIosDataDir(cDataDir)) {
		return 1
	}
	return 0
}

//export Rtx5SuspendMobileBridge
func Rtx5SuspendMobileBridge() {
	suspendMobileBridge()
}

//export Rtx5TrimMobileBridgeMemory
func Rtx5TrimMobileBridgeMemory() {
	trimMobileBridgeMemory()
}
