//go:build darwin || ios

package clientcore

import (
	"net"
	"syscall"
)

// setSocketNoSigPipeControl is a net.Dialer / net.ListenConfig Control hook
// that sets SO_NOSIGPIPE=1 on every Darwin/iOS socket at creation time, so a
// write to a peer-reclaimed loopback or tunnel socket returns EPIPE instead
// of delivering a fatal SIGPIPE that kills the app (`RTX5-MOBILE-P` et al.).
// Kernel-level per-socket exclusion complements the process-wide
// signal.Ignore(syscall.SIGPIPE) in sigpipe_unix.go.
func setSocketNoSigPipeControl(network, address string, c syscall.RawConn) error {
	var serr error
	if err := c.Control(func(fd uintptr) {
		serr = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, syscall.SO_NOSIGPIPE, 1)
	}); err != nil {
		return err
	}
	return serr
}

// setConnNoSigPipe applies SO_NOSIGPIPE=1 to an already-established
// connection (e.g. one returned by Listener.Accept) on Darwin/iOS.
func setConnNoSigPipe(conn net.Conn) {
	if conn == nil {
		return
	}
	sc, ok := conn.(syscall.Conn)
	if !ok {
		return
	}
	raw, err := sc.SyscallConn()
	if err != nil {
		return
	}
	_ = raw.Control(func(fd uintptr) {
		_ = syscall.SetsockoptInt(int(fd), syscall.SOL_SOCKET, syscall.SO_NOSIGPIPE, 1)
	})
}
