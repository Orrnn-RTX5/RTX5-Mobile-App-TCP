//go:build (ios || darwin) && cgo

package main

import "C"
import (
	"os"
	"os/signal"
	"syscall"

	"rtx5-desktop-clients/clientcore"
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
	signal.Ignore(syscall.SIGPIPE)
	startMobileBridge(resolveIosDataDir(cDataDir))
}

//export Rtx5EnsureMobileBridgeActive
func Rtx5EnsureMobileBridgeActive(cDataDir *C.char) C.int {
	signal.Ignore(syscall.SIGPIPE)
	if ensureMobileBridgeActive(resolveIosDataDir(cDataDir)) {
		return 1
	}
	return 0
}

//export Rtx5SuspendMobileBridge
func Rtx5SuspendMobileBridge() {
	signal.Ignore(syscall.SIGPIPE)
	suspendMobileBridge()
}

//export Rtx5TrimMobileBridgeMemory
func Rtx5TrimMobileBridgeMemory() {
	signal.Ignore(syscall.SIGPIPE)
	trimMobileBridgeMemory()
}

//export Rtx5NotifyMobileNetworkChanged
func Rtx5NotifyMobileNetworkChanged() {
	signal.Ignore(syscall.SIGPIPE)
	clientcore.NotifyMobileNetworkChanged()
}
