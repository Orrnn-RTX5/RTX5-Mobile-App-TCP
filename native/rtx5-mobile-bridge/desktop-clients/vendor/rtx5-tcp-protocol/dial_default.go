//go:build !(ios && cgo)

package rtx5tcp

import (
	"context"
	"net"
	"time"
)

func dialPlatformTCP(addr string, timeout time.Duration) (net.Conn, error) {
	d := net.Dialer{Timeout: timeout, Control: setSocketNoSigPipeControl}
	return d.DialContext(context.Background(), "tcp", addr)
}
