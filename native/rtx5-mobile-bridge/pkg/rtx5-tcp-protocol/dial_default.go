//go:build !(ios && cgo)

package rtx5tcp

import (
	"net"
	"time"
)

func dialPlatformTCP(addr string, timeout time.Duration) (net.Conn, error) {
	return net.DialTimeout("tcp", addr, timeout)
}
