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
	"context"
	"net"
	"strings"
	"time"
	"unsafe"
)

// Bound concurrent CGO getaddrinfo() calls so a stalled Darwin mDNSResponder
// cannot pile up unbounded OS threads (512 KiB - 1 MiB stack each) under reconnect loops.
var nat64ResolveSem = make(chan struct{}, 2)

// dialTCPNoSigPipe dials with SO_NOSIGPIPE=1 (Darwin/iOS) so writes to
// OS-reclaimed sockets return EPIPE instead of a fatal SIGPIPE.
func dialTCPNoSigPipe(addr string, timeout time.Duration) (net.Conn, error) {
	d := net.Dialer{Timeout: timeout, Control: setSocketNoSigPipeControl}
	return d.DialContext(context.Background(), "tcp", addr)
}

func dialPlatformTCP(addr string, timeout time.Duration) (net.Conn, error) {
	if timeout <= 0 {
		timeout = 10 * time.Second
	}
	host, port, err := net.SplitHostPort(strings.TrimSpace(addr))
	if err != nil || host == "" || port == "" {
		return dialTCPNoSigPipe(addr, timeout)
	}
	// Loopback addresses do not need NAT64 synthesis.
	if host == "127.0.0.1" || host == "::1" || strings.EqualFold(host, "localhost") {
		return dialTCPNoSigPipe(addr, timeout)
	}

	startedAt := time.Now()

	// Bound Darwin CGO getaddrinfo() so an unresponsive DNS/mDNSResponder on
	// wake or Wi-Fi/cellular transition cannot stall c.dialMu or eat half the dial budget.
	resolveBudget := timeout / 4
	if resolveBudget > 1500*time.Millisecond {
		resolveBudget = 1500 * time.Millisecond
	}
	if resolveBudget < 500*time.Millisecond {
		resolveBudget = 500 * time.Millisecond
	}

	select {
	case nat64ResolveSem <- struct{}{}:
	default:
		// Both NAT64 resolver slots are already blocked in DNS; dial directly without spawning more pthreads.
		return dialTCPNoSigPipe(addr, timeout)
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
			return dialTCPNoSigPipe(addr, timeout)
		}
		resolvedCSV = res.csv
	case <-time.After(resolveBudget):
		remaining := timeout - resolveBudget
		if remaining < time.Second {
			remaining = time.Second
		}
		return dialTCPNoSigPipe(addr, remaining)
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

	remaining := timeout - time.Since(startedAt)
	if remaining < timeout/2 {
		remaining = timeout / 2
	}
	if remaining < time.Second {
		remaining = time.Second
	}

	if len(targets) == 0 {
		return dialTCPNoSigPipe(addr, remaining)
	}
	if len(targets) == 1 {
		return dialTCPNoSigPipe(targets[0], remaining)
	}

	// RFC 8305-style staggered Happy Eyeballs: launch the primary target (e.g.
	// NAT64-synthesized IPv6) immediately with the FULL remaining budget, and only
	// launch fallback target(s) after a 300ms head-start stagger (or immediately
	// if primary fails fast). Cancel losing dials as soon as the first connects.
	const happyEyeballsStagger = 300 * time.Millisecond

	ctx, cancel := context.WithTimeout(context.Background(), remaining)
	defer cancel()

	type dialAttemptResult struct {
		conn net.Conn
		err  error
	}
	attemptCh := make(chan dialAttemptResult, len(targets))

	startAttempt := func(target string) {
		go func(t string) {
			d := net.Dialer{Control: setSocketNoSigPipeControl}
			conn, derr := d.DialContext(ctx, "tcp", t)
			attemptCh <- dialAttemptResult{conn: conn, err: derr}
		}(target)
	}

	drainLosers := func(pending int) {
		if pending <= 0 {
			return
		}
		go func(n int) {
			for i := 0; i < n; i++ {
				r := <-attemptCh
				if r.conn != nil {
					_ = r.conn.Close()
				}
			}
		}(pending)
	}

	started := 1
	failed := 0
	var lastErr error
	startAttempt(targets[0])

	staggerTimer := time.NewTimer(happyEyeballsStagger)
	defer staggerTimer.Stop()

	for {
		if started < len(targets) {
			select {
			case res := <-attemptCh:
				if res.err == nil && res.conn != nil {
					cancel()
					drainLosers(started - failed - 1)
					return res.conn, nil
				}
				failed++
				if res.err != nil {
					lastErr = res.err
				}
				if started < len(targets) {
					if !staggerTimer.Stop() {
						select {
						case <-staggerTimer.C:
						default:
						}
					}
					startAttempt(targets[started])
					started++
					if started < len(targets) {
						staggerTimer.Reset(happyEyeballsStagger)
					}
				}
			case <-staggerTimer.C:
				startAttempt(targets[started])
				started++
				if started < len(targets) {
					staggerTimer.Reset(happyEyeballsStagger)
				}
			case <-ctx.Done():
				drainLosers(started - failed)
				if lastErr != nil {
					return nil, lastErr
				}
				return nil, ctx.Err()
			}
		} else {
			if failed >= started {
				break
			}
			select {
			case res := <-attemptCh:
				if res.err == nil && res.conn != nil {
					cancel()
					drainLosers(started - failed - 1)
					return res.conn, nil
				}
				failed++
				if res.err != nil {
					lastErr = res.err
				}
			case <-ctx.Done():
				drainLosers(started - failed)
				if lastErr != nil {
					return nil, lastErr
				}
				return nil, ctx.Err()
			}
		}
	}

	if lastErr != nil {
		return nil, lastErr
	}
	return dialTCPNoSigPipe(addr, remaining)
}
