//go:build !darwin && !ios

package clientcore

import (
	"net"
	"syscall"
)

// setSocketNoSigPipeControl is a no-op outside Darwin/iOS: SO_NOSIGPIPE only
// exists on BSD/Darwin sockets, and other platforms rely on the process-wide
// SIGPIPE ignore (sigpipe_unix.go / sigpipe_windows.go).
func setSocketNoSigPipeControl(network, address string, c syscall.RawConn) error {
	return nil
}

// setConnNoSigPipe is a no-op outside Darwin/iOS (see above).
func setConnNoSigPipe(conn net.Conn) {}
