//go:build !windows

package clientcore

import (
	"os/signal"
	"syscall"
)

// ignoreSigPipe disables fatal SIGPIPE termination on iOS/Android/POSIX when
// writing to sockets reclaimed by the OS across background suspension.
func ignoreSigPipe() {
	signal.Ignore(syscall.SIGPIPE)
}
