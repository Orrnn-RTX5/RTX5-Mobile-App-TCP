//go:build !darwin && !ios

package rtx5tcp

import (
	"net"
	"syscall"
)

// setSocketNoSigPipeControl is a no-op outside Darwin/iOS: SO_NOSIGPIPE only
// exists on BSD/Darwin sockets.
func setSocketNoSigPipeControl(network, address string, c syscall.RawConn) error {
	return nil
}

// setConnNoSigPipe is a no-op outside Darwin/iOS (see above).
func setConnNoSigPipe(conn net.Conn) {}
