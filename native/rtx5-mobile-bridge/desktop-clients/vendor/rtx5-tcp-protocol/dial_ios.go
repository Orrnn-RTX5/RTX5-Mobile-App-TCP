//go:build ios && cgo

package rtx5tcp

/*
#include <stdlib.h>
#include <string.h>
#include <sys/types.h>
#include <sys/socket.h>
#include <netinet/in.h>
#include <netdb.h>
#include <arpa/inet.h>

// rtx5ResolveAddressNAT64 resolves host/port via Darwin getaddrinfo(AF_UNSPEC)
// WITHOUT AI_NUMERICHOST so iOS automatically synthesizes NAT64 IPv6 addresses
// for IPv4 literals (e.g., 51.195.188.172) on IPv6-only cellular networks and
// Apple App Review NAT64 environments.
static int rtx5ResolveAddressNAT64(const char *host, const char *port, char *outBuf, size_t outBufLen) {
	if (!host || !port || !outBuf || outBufLen < 2) {
		return -1;
	}
	outBuf[0] = '\0';

	struct addrinfo hints;
	memset(&hints, 0, sizeof(hints));
	hints.ai_family = AF_UNSPEC;
	hints.ai_socktype = SOCK_STREAM;
#ifdef AI_DEFAULT
	hints.ai_flags = AI_DEFAULT;
#else
	hints.ai_flags = 0;
#endif

	struct addrinfo *res = NULL;
	int gaiErr = getaddrinfo(host, port, &hints, &res);
	if (gaiErr != 0 || res == NULL) {
		return gaiErr != 0 ? gaiErr : -1;
	}

	size_t used = 0;
	int count = 0;
	for (struct addrinfo *p = res; p != NULL; p = p->ai_next) {
		char ipStr[INET6_ADDRSTRLEN];
		memset(ipStr, 0, sizeof(ipStr));
		if (p->ai_family == AF_INET6) {
			struct sockaddr_in6 *sin6 = (struct sockaddr_in6 *)p->ai_addr;
			if (inet_ntop(AF_INET6, &(sin6->sin6_addr), ipStr, sizeof(ipStr)) == NULL) {
				continue;
			}
		} else if (p->ai_family == AF_INET) {
			struct sockaddr_in *sin4 = (struct sockaddr_in *)p->ai_addr;
			if (inet_ntop(AF_INET, &(sin4->sin_addr), ipStr, sizeof(ipStr)) == NULL) {
				continue;
			}
		} else {
			continue;
		}
		size_t ipLen = strlen(ipStr);
		if (ipLen == 0) {
			continue;
		}
		size_t need = ipLen + (count > 0 ? 1 : 0) + 1;
		if (used + need > outBufLen) {
			break;
		}
		if (count > 0) {
			outBuf[used++] = ',';
		}
		memcpy(outBuf + used, ipStr, ipLen);
		used += ipLen;
		outBuf[used] = '\0';
		count++;
	}
	freeaddrinfo(res);
	return count > 0 ? 0 : -1;
}
*/
import "C"

import (
	"net"
	"strings"
	"time"
	"unsafe"
)

// Bound concurrent CGO getaddrinfo() calls so a stalled Darwin mDNSResponder
// cannot pile up unbounded OS threads (512 KiB - 1 MiB stack each) under reconnect loops.
var nat64ResolveSem = make(chan struct{}, 2)

func dialPlatformTCP(addr string, timeout time.Duration) (net.Conn, error) {
	host, port, err := net.SplitHostPort(strings.TrimSpace(addr))
	if err != nil || host == "" || port == "" {
		return net.DialTimeout("tcp", addr, timeout)
	}
	// Loopback addresses do not need NAT64 synthesis.
	if host == "127.0.0.1" || host == "::1" || strings.EqualFold(host, "localhost") {
		return net.DialTimeout("tcp", addr, timeout)
	}

	// Bound Darwin CGO getaddrinfo() so an unresponsive DNS/mDNSResponder on
	// wake or Wi-Fi/cellular transition cannot stall c.dialMu for 30-60 seconds.
	resolveBudget := timeout / 2
	if resolveBudget > 2500*time.Millisecond {
		resolveBudget = 2500 * time.Millisecond
	}
	if resolveBudget < 600*time.Millisecond {
		resolveBudget = 600 * time.Millisecond
	}

	select {
	case nat64ResolveSem <- struct{}{}:
	default:
		// Both NAT64 resolver slots are already blocked in DNS; dial directly without spawning more pthreads.
		return net.DialTimeout("tcp", addr, timeout)
	}

	type nat64Result struct {
		rc  C.int
		csv string
	}
	resCh := make(chan nat64Result, 1)
	go func(h, p string) {
		defer func() { <-nat64ResolveSem }()
		cHost := C.CString(h)
		cPort := C.CString(p)
		defer C.free(unsafe.Pointer(cHost))
		defer C.free(unsafe.Pointer(cPort))

		var buf [1024]C.char
		rc := C.rtx5ResolveAddressNAT64(cHost, cPort, &buf[0], C.size_t(len(buf)))
		csv := ""
		if rc == 0 {
			csv = C.GoString(&buf[0])
		}
		resCh <- nat64Result{rc: rc, csv: csv}
	}(host, port)

	var resolvedCSV string
	select {
	case res := <-resCh:
		if res.rc != 0 || res.csv == "" {
			return net.DialTimeout("tcp", addr, timeout)
		}
		resolvedCSV = res.csv
	case <-time.After(resolveBudget):
		remaining := timeout - resolveBudget
		if remaining < time.Second {
			remaining = time.Second
		}
		return net.DialTimeout("tcp", addr, remaining)
	}

	rawIPs := strings.Split(resolvedCSV, ",")
	seen := make(map[string]struct{}, len(rawIPs))
	targets := make([]string, 0, len(rawIPs)+1)
	for _, rawIP := range rawIPs {
		ip := strings.TrimSpace(rawIP)
		if ip == "" {
			continue
		}
		if _, dup := seen[ip]; dup {
			continue
		}
		seen[ip] = struct{}{}
		targets = append(targets, net.JoinHostPort(ip, port))
	}
	if _, dup := seen[host]; !dup {
		targets = append(targets, net.JoinHostPort(host, port))
	}

	deadline := time.Now().Add(timeout)
	var lastErr error
	for i, target := range targets {
		remaining := time.Until(deadline)
		if remaining <= 0 {
			break
		}
		perAttempt := remaining
		if len(targets)-i > 1 {
			split := remaining / time.Duration(len(targets)-i)
			if split >= 1200*time.Millisecond {
				perAttempt = split
			}
		}
		conn, derr := net.DialTimeout("tcp", target, perAttempt)
		if derr == nil {
			return conn, nil
		}
		lastErr = derr
	}
	if lastErr != nil {
		return nil, lastErr
	}
	return net.DialTimeout("tcp", addr, timeout)
}
