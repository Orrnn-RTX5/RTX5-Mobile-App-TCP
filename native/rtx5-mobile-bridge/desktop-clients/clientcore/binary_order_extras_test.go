package clientcore

import (
	"bytes"
	"encoding/binary"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	rtx5tcp "rtx5-tcp-protocol"
)

func TestResolveBinaryOrderPayloadEndPreservesTLVExtras(t *testing.T) {
	token := []byte("jwt-token")
	baseLen := rtx5tcp.BinaryOrderFastReqHeaderSize + 2 + len(token)
	extras := []byte{
		0x06, 0x00, // extrasLen = 6
		0x18, 0x01, 0x02, // tag 0x18 (FillPolicy), len 1, val 2 (IOC)
		0x19, 0x01, 0x03, // tag 0x19 (TimeType), len 1, val 3 (SPECIFIED_DAY)
	}

	frame := make([]byte, baseLen+len(extras))
	binary.LittleEndian.PutUint16(frame[4:6], binaryOrderFlagHasExtras)
	binary.LittleEndian.PutUint16(frame[128:130], uint16(len(token)))
	copy(frame[130:130+len(token)], token)
	copy(frame[baseLen:], extras)

	end, ok := resolveBinaryOrderPayloadEnd(frame, baseLen, binaryOrderFlagHasExtras)
	if !ok {
		t.Fatalf("expected valid extras trailer")
	}
	if end != len(frame) {
		t.Fatalf("expected end=%d, got %d", len(frame), end)
	}
	if !bytes.Equal(frame[baseLen:end], extras) {
		t.Fatalf("extras mismatch: got %x want %x", frame[baseLen:end], extras)
	}

	// Missing extras when binaryOrderFlagHasExtras is set must fail closed.
	truncated := frame[:baseLen]
	if _, ok := resolveBinaryOrderPayloadEnd(truncated, baseLen, binaryOrderFlagHasExtras); ok {
		t.Fatalf("expected truncated extras frame to be rejected")
	}

	// When binaryOrderFlagHasExtras is cleared, canonical length stops at baseLen.
	endNoExtras, ok := resolveBinaryOrderPayloadEnd(frame, baseLen, 0)
	if !ok || endNoExtras != baseLen {
		t.Fatalf("expected baseLen=%d without extras flag, got %d (ok=%v)", baseLen, endNoExtras, ok)
	}
}

func TestBuildTokenlessOrderPayloadPreservesExtras(t *testing.T) {
	hdr := make([]byte, rtx5tcp.BinaryOrderFastReqHeaderSize)
	binary.LittleEndian.PutUint16(hdr[4:6], binaryOrderFlagHasExtras)
	extras := []byte{0x03, 0x00, 0x18, 0x01, 0x04}

	payload, owned := buildTokenlessOrderPayload(nil, hdr, "abc.def.ghi", extras)
	if owned != nil {
		t.Fatalf("expected nil ownedPool when dst is nil")
	}
	expectedLen := rtx5tcp.BinaryOrderFastReqHeaderSize + 2 + len("abc.def.ghi") + len(extras)
	if len(payload) != expectedLen {
		t.Fatalf("expected len=%d, got %d", expectedLen, len(payload))
	}
	if !bytes.Equal(payload[len(payload)-len(extras):], extras) {
		t.Fatalf("tokenless payload lost trailing extras: %x", payload)
	}
}

func makeTestModeBWSFrame(reqID uint32, req rtx5tcp.BinaryOrderFastReq, extras []byte) []byte {
	out := make([]byte, 4, 4+rtx5tcp.BinaryOrderFastReqHeaderSize+2+len(req.AuthToken)+len(extras))
	binary.LittleEndian.PutUint32(out[0:4], reqID)
	out = rtx5tcp.AppendBinaryOrderFastReq(out, req)
	if len(extras) > 0 {
		out = append(out, extras...)
	}
	return out
}

func makeTestModeAWSFrame(reqID uint32, req rtx5tcp.BinaryOrderFastReq) []byte {
	req.AuthToken = ""
	out := make([]byte, 4, 4+rtx5tcp.BinaryOrderFastReqHeaderSize+2)
	binary.LittleEndian.PutUint32(out[0:4], reqID)
	out = rtx5tcp.AppendBinaryOrderFastReq(out, req)
	return out[:4+rtx5tcp.BinaryOrderFastReqHeaderSize]
}

func readWSOrderResp(t *testing.T, ws *websocket.Conn) (uint32, rtx5tcp.BinaryOrderFastResp) {
	t.Helper()
	_ = ws.SetReadDeadline(time.Now().Add(3 * time.Second))
	mt, payload, err := ws.ReadMessage()
	if err != nil {
		t.Fatalf("ws ReadMessage failed: %v", err)
	}
	if mt != websocket.BinaryMessage || len(payload) < 4 {
		t.Fatalf("unexpected ws frame type=%d len=%d", mt, len(payload))
	}
	reqID := binary.LittleEndian.Uint32(payload[0:4])
	resp, err := rtx5tcp.DecodeBinaryOrderFastResp(payload[4:])
	if err != nil {
		t.Fatalf("DecodeBinaryOrderFastResp failed: %v", err)
	}
	return reqID, resp
}

func TestModeBRejectsMalformedFramesBeforeCachingToken(t *testing.T) {
	dc := &DesktopClient{
		cfg: AppConfig{Kind: KindTerminal},
	}

	srv := httptest.NewServer(http.HandlerFunc(dc.serveLocalBinaryOrderWS))
	defer srv.Close()

	wsURL := "ws" + strings.TrimPrefix(srv.URL, "http")
	ws, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("dial ws failed: %v", err)
	}
	defer ws.Close()

	validReq := rtx5tcp.BinaryOrderFastReq{
		Action:       rtx5tcp.BinaryOrderActionPlaceMarket,
		Side:         rtx5tcp.BinaryOrderSideBuy,
		AccountLogin: 9003,
		Volume:       0.10,
		Symbol:       rtx5tcp.PackBinarySymbol("EURUSD"),
	}

	// 1) Invalid extras trailer on Mode B frame must NOT cache connToken or cachedOrderAuthToken.
	badExtrasReq := validReq
	badExtrasReq.Flags = binaryOrderFlagHasExtras
	badExtrasReq.AuthToken = "untrusted-bad-extras-token"
	badExtrasFrame := makeTestModeBWSFrame(1, badExtrasReq, []byte{0x04, 0x00, 0x18, 0x05}) // truncated TLV
	if err := ws.WriteMessage(websocket.BinaryMessage, badExtrasFrame); err != nil {
		t.Fatalf("write badExtrasFrame failed: %v", err)
	}
	if id, resp := readWSOrderResp(t, ws); id != 1 || resp.Status != rtx5tcp.BinaryOrderStatusBadRequest {
		t.Fatalf("expected 400 for bad extras frame, got id=%d status=%d code=%s", id, resp.Status, resp.ErrorCode)
	}
	if got := dc.getCachedOrderAuthToken(); got != "" {
		t.Fatalf("bad extras Mode B frame leaked into cachedOrderAuthToken: %q", got)
	}

	// 2) Truncated Mode B frame (declared tokenLen > remaining bytes) must NOT cache token.
	truncFrame := makeTestModeBWSFrame(2, func() rtx5tcp.BinaryOrderFastReq {
		r := validReq
		r.AuthToken = "untrusted-trunc-token"
		return r
	}(), nil)
	truncFrame = truncFrame[:len(truncFrame)-3]
	if err := ws.WriteMessage(websocket.BinaryMessage, truncFrame); err != nil {
		t.Fatalf("write truncFrame failed: %v", err)
	}
	if id, resp := readWSOrderResp(t, ws); id != 2 || resp.Status != rtx5tcp.BinaryOrderStatusBadRequest {
		t.Fatalf("expected 400 for truncated frame, got id=%d status=%d code=%s", id, resp.Status, resp.ErrorCode)
	}
	if got := dc.getCachedOrderAuthToken(); got != "" {
		t.Fatalf("truncated Mode B frame leaked into cachedOrderAuthToken: %q", got)
	}

	// 3) Invalid binary order header (Volume == 0 on market order) must NOT cache token.
	badHeaderReq := validReq
	badHeaderReq.Volume = 0
	badHeaderReq.AuthToken = "untrusted-bad-header-token"
	if err := ws.WriteMessage(websocket.BinaryMessage, makeTestModeBWSFrame(3, badHeaderReq, nil)); err != nil {
		t.Fatalf("write badHeaderFrame failed: %v", err)
	}
	if id, resp := readWSOrderResp(t, ws); id != 3 || resp.Status != rtx5tcp.BinaryOrderStatusBadRequest || resp.ErrorCode != "INVALID_ORDER_PARAMS" {
		t.Fatalf("expected 400 INVALID_ORDER_PARAMS for bad header, got id=%d status=%d code=%s", id, resp.Status, resp.ErrorCode)
	}
	if got := dc.getCachedOrderAuthToken(); got != "" {
		t.Fatalf("invalid header Mode B frame leaked into cachedOrderAuthToken: %q", got)
	}

	// 4) Subsequent Mode A frame must still fail with 401 AUTH_TOKEN_REQUIRED, proving connToken is still empty.
	if err := ws.WriteMessage(websocket.BinaryMessage, makeTestModeAWSFrame(4, validReq)); err != nil {
		t.Fatalf("write Mode A check frame failed: %v", err)
	}
	if id, resp := readWSOrderResp(t, ws); id != 4 || resp.Status != rtx5tcp.BinaryOrderStatusUnauthorized || resp.ErrorCode != "AUTH_TOKEN_REQUIRED" {
		t.Fatalf("expected 401 AUTH_TOKEN_REQUIRED (connToken must be empty), got id=%d status=%d code=%s", id, resp.Status, resp.ErrorCode)
	}

	// 5) Valid Mode B frame (with valid TLV extras) MUST cache both connToken and cachedOrderAuthToken.
	goodReq := validReq
	goodReq.Flags = binaryOrderFlagHasExtras
	goodReq.AuthToken = "trusted-valid-token"
	goodExtras := []byte{0x03, 0x00, 0x18, 0x01, 0x02}
	if err := ws.WriteMessage(websocket.BinaryMessage, makeTestModeBWSFrame(5, goodReq, goodExtras)); err != nil {
		t.Fatalf("write good Mode B frame failed: %v", err)
	}
	if id, resp := readWSOrderResp(t, ws); id != 5 || resp.Status != 503 || resp.ErrorCode != "TCP_TUNNEL_DISCONNECTED" {
		t.Fatalf("expected valid Mode B frame to pass validation and reach dispatch (503), got id=%d status=%d code=%s", id, resp.Status, resp.ErrorCode)
	}
	if got := dc.getCachedOrderAuthToken(); got != "trusted-valid-token" {
		t.Fatalf("expected cachedOrderAuthToken=%q, got %q", "trusted-valid-token", got)
	}

	// 6) Mode A frame now succeeds validation using connToken (reaches dispatch -> 503).
	if err := ws.WriteMessage(websocket.BinaryMessage, makeTestModeAWSFrame(6, validReq)); err != nil {
		t.Fatalf("write Mode A frame after cache failed: %v", err)
	}
	if id, resp := readWSOrderResp(t, ws); id != 6 || resp.Status != 503 || resp.ErrorCode != "TCP_TUNNEL_DISCONNECTED" {
		t.Fatalf("expected Mode A to use cached connToken (503), got id=%d status=%d code=%s", id, resp.Status, resp.ErrorCode)
	}

	// 7) Another malformed Mode B frame with a different token must NOT overwrite trusted-valid-token.
	overwriteReq := validReq
	overwriteReq.Volume = 0
	overwriteReq.AuthToken = "attacker-overwrite-token"
	if err := ws.WriteMessage(websocket.BinaryMessage, makeTestModeBWSFrame(7, overwriteReq, nil)); err != nil {
		t.Fatalf("write overwrite attempt failed: %v", err)
	}
	if id, resp := readWSOrderResp(t, ws); id != 7 || resp.Status != rtx5tcp.BinaryOrderStatusBadRequest {
		t.Fatalf("expected 400 for overwrite attempt, got id=%d status=%d code=%s", id, resp.Status, resp.ErrorCode)
	}
	if got := dc.getCachedOrderAuthToken(); got != "trusted-valid-token" {
		t.Fatalf("malformed Mode B frame overwrote cachedOrderAuthToken: got %q, want %q", got, "trusted-valid-token")
	}

	// 8) Oversized WebSocket frame (> RTOMaxPayloadBytes) must not poison cachedOrderAuthToken.
	oversizedReq := validReq
	oversizedReq.AuthToken = strings.Repeat("x", rtx5tcp.RTOMaxPayloadBytes)
	_ = ws.WriteMessage(websocket.BinaryMessage, makeTestModeBWSFrame(8, oversizedReq, nil))
	if got := dc.getCachedOrderAuthToken(); got != "trusted-valid-token" {
		t.Fatalf("oversized frame altered cachedOrderAuthToken: got %q", got)
	}
}

func waitForCondition(t *testing.T, timeout time.Duration, desc string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", desc)
}

func TestSuspendMobileBridgeAndIdleLoopbackConns(t *testing.T) {
	mainRawLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen main failed: %v", err)
	}
	fastRawLn, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		_ = mainRawLn.Close()
		t.Fatalf("listen fast failed: %v", err)
	}

	mainAddr := mainRawLn.Addr().String()
	fastAddr := fastRawLn.Addr().String()

	holdEntered := make(chan struct{})
	holdRelease := make(chan struct{})
	var holdOnce sync.Once

	dc := &DesktopClient{
		cfg:             AppConfig{Kind: KindSuperAdmin},
		localListenAddr: mainAddr,
		fastListenAddr:  fastAddr,
		mainListener:    tcpNoDelayListener{Listener: mainRawLn},
		fastListener:    tcpNoDelayListener{Listener: fastRawLn},
	}

	mainSrv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/hold" {
				holdOnce.Do(func() { close(holdEntered) })
				<-holdRelease
				w.WriteHeader(http.StatusOK)
				_, _ = w.Write([]byte("released"))
				return
			}
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("ok"))
		}),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       30 * time.Second,
		ConnState:         dc.trackLoopbackConnState,
	}
	fastSrv := &http.Server{
		Handler: http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.WriteHeader(http.StatusOK)
			_, _ = w.Write([]byte("fast-ok"))
		}),
		ReadHeaderTimeout: 5 * time.Second,
		IdleTimeout:       30 * time.Second,
		ConnState:         dc.trackLoopbackConnState,
	}

	dc.suspendMu.Lock()
	dc.mainSrv = mainSrv
	dc.fastSrv = fastSrv
	dc.suspendMu.Unlock()

	activeMobileClient.Store(dc)
	defer func() {
		activeMobileClient.Store(nil)
		dc.suspendMu.Lock()
		dc.suspended.Store(false)
		if dc.resumeCh != nil {
			close(dc.resumeCh)
			dc.resumeCh = nil
		}
		dc.suspendMu.Unlock()
		_ = mainSrv.Close()
		_ = fastSrv.Close()
	}()

	mainLoopDone := make(chan struct{})
	fastLoopDone := make(chan struct{})
	go func() {
		defer close(mainLoopDone)
		dc.serveLoopMobileListener(mainSrv, &dc.mainListenerMu, &dc.mainListener, dc.localListenAddr, "main-test")
	}()
	go func() {
		defer close(fastLoopDone)
		dc.serveLoopMobileListener(fastSrv, &dc.fastListenerMu, &dc.fastListener, dc.fastListenAddr, "fast-test")
	}()

	httpClient := &http.Client{
		Transport: &http.Transport{
			DisableKeepAlives: false,
		},
		Timeout: 3 * time.Second,
	}
	defer httpClient.CloseIdleConnections()

	doGet := func(url string) *http.Response {
		resp, gerr := httpClient.Get(url)
		if gerr != nil {
			t.Fatalf("GET %s failed: %v", url, gerr)
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		return resp
	}

	// Open keep-alive connections on both servers so both enter http.StateIdle.
	if resp := doGet("http://" + mainAddr + "/ping"); resp.Close {
		t.Fatalf("expected keep-alive on mainSrv before suspend")
	}
	if resp := doGet("http://" + fastAddr + "/fast"); resp.Close {
		t.Fatalf("expected keep-alive on fastSrv before suspend")
	}

	// Also open one active in-flight request on a separate client so mainSrv has both
	// an idle connection and an active connection simultaneously.
	holdClient := &http.Client{
		Transport: &http.Transport{
			DisableKeepAlives: false,
		},
		Timeout: 3 * time.Second,
	}
	defer holdClient.CloseIdleConnections()

	activeRespCh := make(chan error, 1)
	go func() {
		resp, gerr := holdClient.Get("http://" + mainAddr + "/hold")
		if gerr != nil {
			activeRespCh <- gerr
			return
		}
		_, _ = io.Copy(io.Discard, resp.Body)
		_ = resp.Body.Close()
		activeRespCh <- nil
	}()
	<-holdEntered

	waitForCondition(t, 2*time.Second, "2 idle and 1 active loopback connections", func() bool {
		dc.loopbackConnsMu.Lock()
		defer dc.loopbackConnsMu.Unlock()
		idleCount := 0
		activeCount := 0
		for _, st := range dc.loopbackConns {
			switch st {
			case http.StateIdle:
				idleCount++
			case http.StateActive:
				activeCount++
			}
		}
		return idleCount == 2 && activeCount == 1
	})

	// closeIdleLoopbackConns must close only StateIdle connections without tearing down listeners or StateActive.
	dc.closeIdleLoopbackConns()

	waitForCondition(t, 2*time.Second, "idle connections closed while active connection remains", func() bool {
		dc.loopbackConnsMu.Lock()
		defer dc.loopbackConnsMu.Unlock()
		idleCount := 0
		activeCount := 0
		for _, st := range dc.loopbackConns {
			switch st {
			case http.StateIdle:
				idleCount++
			case http.StateActive:
				activeCount++
			}
		}
		return idleCount == 0 && activeCount == 1
	})

	// Release active request; with keep-alives disabled it should complete and close cleanly.
	close(holdRelease)
	if aerr := <-activeRespCh; aerr != nil {
		t.Fatalf("active /hold request failed during closeIdleLoopbackConns: %v", aerr)
	}
	waitForCondition(t, 2*time.Second, "all connections closed after active finishes with keep-alives disabled", func() bool {
		dc.loopbackConnsMu.Lock()
		defer dc.loopbackConnsMu.Unlock()
		return len(dc.loopbackConns) == 0
	})

	// Re-enable keep-alives, establish fresh idle connections, then test full SuspendMobileBridge -> EnsureMobileBridgeActive.
	mainSrv.SetKeepAlivesEnabled(true)
	fastSrv.SetKeepAlivesEnabled(true)
	if resp := doGet("http://" + mainAddr + "/ping"); resp.Close {
		t.Fatalf("expected keep-alive after re-enabling")
	}
	if resp := doGet("http://" + fastAddr + "/fast"); resp.Close {
		t.Fatalf("expected keep-alive on fastSrv after re-enabling")
	}
	waitForCondition(t, 2*time.Second, "2 idle connections before SuspendMobileBridge", func() bool {
		dc.loopbackConnsMu.Lock()
		defer dc.loopbackConnsMu.Unlock()
		idleCount := 0
		for _, st := range dc.loopbackConns {
			if st == http.StateIdle {
				idleCount++
			}
		}
		return idleCount == 2
	})

	SuspendMobileBridge()
	if !dc.suspended.Load() {
		t.Fatalf("expected suspended=true after SuspendMobileBridge")
	}
	waitForCondition(t, 2*time.Second, "loopbackConns drained on SuspendMobileBridge", func() bool {
		dc.loopbackConnsMu.Lock()
		defer dc.loopbackConnsMu.Unlock()
		return len(dc.loopbackConns) == 0
	})

	// Listeners/serveLoopMobileListener must NOT have exited (srv.Close was never called).
	select {
	case <-mainLoopDone:
		t.Fatalf("serveLoopMobileListener(main) exited on SuspendMobileBridge")
	case <-fastLoopDone:
		t.Fatalf("serveLoopMobileListener(fast) exited on SuspendMobileBridge")
	default:
	}

	if !EnsureMobileBridgeActive() {
		t.Fatalf("expected EnsureMobileBridgeActive to return true")
	}
	if dc.suspended.Load() {
		t.Fatalf("expected suspended=false after EnsureMobileBridgeActive")
	}

	// Verify both listeners rebound and keep-alives are re-enabled.
	resumeClient := &http.Client{
		Transport: &http.Transport{
			DisableKeepAlives: false,
		},
		Timeout: 2 * time.Second,
	}
	defer resumeClient.CloseIdleConnections()

	checkRebound := func(url string) {
		var lastErr error
		deadline := time.Now().Add(3 * time.Second)
		for time.Now().Before(deadline) {
			resp, gerr := resumeClient.Get(url)
			if gerr == nil {
				_, _ = io.Copy(io.Discard, resp.Body)
				_ = resp.Body.Close()
				if resp.StatusCode != http.StatusOK {
					t.Fatalf("unexpected status %d for %s", resp.StatusCode, url)
				}
				if resp.Close {
					t.Fatalf("expected keep-alive re-enabled (resp.Close=false) after EnsureMobileBridgeActive for %s", url)
				}
				return
			}
			lastErr = gerr
			time.Sleep(25 * time.Millisecond)
		}
		t.Fatalf("listener %s did not rebind after EnsureMobileBridgeActive: %v", url, lastErr)
	}

	checkRebound("http://" + mainAddr + "/ping")
	checkRebound("http://" + fastAddr + "/fast")

	_ = mainSrv.Close()
	_ = fastSrv.Close()
	select {
	case <-mainLoopDone:
	case <-time.After(2 * time.Second):
		t.Fatalf("main serveLoopMobileListener did not exit on Close")
	}
	select {
	case <-fastLoopDone:
	case <-time.After(2 * time.Second):
		t.Fatalf("fast serveLoopMobileListener did not exit on Close")
	}
}

func TestServeLocalBinaryOrderRejectsMalformedRequestsBeforeCachingToken(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatalf("listen failed: %v", err)
	}
	var dialCount atomic.Int32
	acceptDone := make(chan struct{})
	go func() {
		defer close(acceptDone)
		for {
			conn, aerr := ln.Accept()
			if aerr != nil {
				return
			}
			dialCount.Add(1)
			_ = conn.Close()
		}
	}()
	defer func() {
		_ = ln.Close()
		<-acceptDone
	}()

	dc := &DesktopClient{
		cfg:           AppConfig{Kind: KindTerminal},
		targetTCPAddr: ln.Addr().String(),
	}
	srv := httptest.NewServer(http.HandlerFunc(dc.serveLocalBinaryOrder))
	defer srv.Close()

	validReq := rtx5tcp.BinaryOrderFastReq{
		Action:       rtx5tcp.BinaryOrderActionPlaceMarket,
		Side:         rtx5tcp.BinaryOrderSideBuy,
		AccountLogin: 9003,
		Volume:       0.10,
		Symbol:       rtx5tcp.PackBinarySymbol("EURUSD"),
	}

	postBinaryOrder := func(payload []byte) (int, rtx5tcp.BinaryOrderFastResp) {
		t.Helper()
		httpResp, perr := http.Post(srv.URL+"/__rtx5_binary_order", "application/octet-stream", bytes.NewReader(payload))
		if perr != nil {
			t.Fatalf("POST /__rtx5_binary_order failed: %v", perr)
		}
		defer httpResp.Body.Close()
		body, rerr := io.ReadAll(httpResp.Body)
		if rerr != nil {
			t.Fatalf("read response body failed: %v", rerr)
		}
		decoded, derr := rtx5tcp.DecodeBinaryOrderFastResp(body)
		if derr != nil {
			t.Fatalf("DecodeBinaryOrderFastResp failed: %v (httpStatus=%d bodyLen=%d)", derr, httpResp.StatusCode, len(body))
		}
		return httpResp.StatusCode, decoded
	}

	// Build malformed payloads all carrying "new-bad-token" (where a token is present).
	badValidateReq := validReq
	badValidateReq.Volume = 0 // fails req.Validate()
	badValidateReq.AuthToken = "new-bad-token"

	badNonBinary := []byte("not-valid-base64-or-binary-frame!!!--new-bad-token")

	truncReq := validReq
	truncReq.AuthToken = "new-bad-token"
	truncFrame := rtx5tcp.EncodeBinaryOrderFastReq(truncReq)
	truncFrame = truncFrame[:len(truncFrame)-3]

	badExtrasTruncReq := validReq
	badExtrasTruncReq.Flags = binaryOrderFlagHasExtras
	badExtrasTruncReq.AuthToken = "new-bad-token"
	badExtrasTruncFrame := append(rtx5tcp.EncodeBinaryOrderFastReq(badExtrasTruncReq), 0x04, 0x00, 0x18, 0x05)

	badExtrasTailFrame := append(rtx5tcp.EncodeBinaryOrderFastReq(badExtrasTruncReq), 0x03, 0x00, 0x18, 0x01, 0x02, 0x99)

	oversizedTokenNeed := rtx5tcp.RTOMaxPayloadBytes - rtx5tcp.BinaryOrderFastReqHeaderSize - 2 + 1
	oversizedToken := "new-bad-token" + strings.Repeat("x", oversizedTokenNeed-len("new-bad-token"))
	oversizedFrame := make([]byte, rtx5tcp.BinaryOrderFastReqHeaderSize+2+len(oversizedToken))
	copy(oversizedFrame[:rtx5tcp.BinaryOrderFastReqHeaderSize], rtx5tcp.EncodeBinaryOrderFastReq(validReq)[:rtx5tcp.BinaryOrderFastReqHeaderSize])
	binary.LittleEndian.PutUint16(oversizedFrame[128:130], uint16(len(oversizedToken)))
	copy(oversizedFrame[130:], oversizedToken)

	oversizedExtrasReq := validReq
	oversizedExtrasReq.Flags = binaryOrderFlagHasExtras
	oversizedExtrasReq.AuthToken = "new-bad-token"
	oversizedExtrasBase := rtx5tcp.EncodeBinaryOrderFastReq(oversizedExtrasReq)
	oversizedExtrasLen := rtx5tcp.RTOMaxPayloadBytes - len(oversizedExtrasBase) + 1
	oversizedExtrasFrame := make([]byte, len(oversizedExtrasBase)+oversizedExtrasLen)
	copy(oversizedExtrasFrame, oversizedExtrasBase)

	cases := []struct {
		name     string
		payload  []byte
		wantCode string
	}{
		{name: "invalid_validate", payload: rtx5tcp.EncodeBinaryOrderFastReq(badValidateReq), wantCode: "INVALID_ORDER_PARAMS"},
		{name: "invalid_corrupt_payload", payload: badNonBinary, wantCode: "INVALID_BINARY_ORDER"},
		{name: "truncated_frame", payload: truncFrame, wantCode: "INVALID_BINARY_ORDER"},
		{name: "malformed_extras_truncated", payload: badExtrasTruncFrame, wantCode: "INVALID_BINARY_ORDER"},
		{name: "malformed_extras_trailing_bytes", payload: badExtrasTailFrame, wantCode: "INVALID_BINARY_ORDER"},
		{name: "oversized_token_payload", payload: oversizedFrame, wantCode: "INVALID_BINARY_ORDER"},
		{name: "oversized_extras_payload", payload: oversizedExtrasFrame, wantCode: "INVALID_BINARY_ORDER"},
	}

	// 1) With unseeded empty token, malformed requests must return HTTP 400 and leave token empty.
	for _, tc := range cases {
		httpStatus, resp := postBinaryOrder(tc.payload)
		if httpStatus != http.StatusBadRequest {
			t.Fatalf("%s (unseeded): expected HTTP 400, got %d", tc.name, httpStatus)
		}
		if resp.Status != rtx5tcp.BinaryOrderStatusBadRequest || resp.ErrorCode != tc.wantCode {
			t.Fatalf("%s (unseeded): expected resp status=400 code=%s, got status=%d code=%s", tc.name, tc.wantCode, resp.Status, resp.ErrorCode)
		}
		if got := dc.getCachedOrderAuthToken(); got != "" {
			t.Fatalf("%s (unseeded): cachedOrderAuthToken mutated to %q", tc.name, got)
		}
	}

	// 2) Pre-seed a valid cachedOrderAuthToken and verify malformed requests NEVER overwrite it or dial upstream.
	dc.setCachedOrderAuthToken("good-token")
	for _, tc := range cases {
		httpStatus, resp := postBinaryOrder(tc.payload)
		if httpStatus != http.StatusBadRequest {
			t.Fatalf("%s (pre-seeded): expected HTTP 400, got %d", tc.name, httpStatus)
		}
		if resp.Status != rtx5tcp.BinaryOrderStatusBadRequest || resp.ErrorCode != tc.wantCode {
			t.Fatalf("%s (pre-seeded): expected resp status=400 code=%s, got status=%d code=%s", tc.name, tc.wantCode, resp.Status, resp.ErrorCode)
		}
		if got := dc.getCachedOrderAuthToken(); got != "good-token" {
			t.Fatalf("%s (pre-seeded): cachedOrderAuthToken overwritten: got %q, want %q", tc.name, got, "good-token")
		}
	}
	if dialed := dialCount.Load(); dialed != 0 {
		t.Fatalf("expected 0 upstream dial attempts for malformed requests, got %d", dialed)
	}

	// 3) Valid request with valid TLV extras passes validation, caches token, and reaches dispatch (503).
	dc.mu.Lock()
	dc.targetTCPAddr = ""
	dc.mu.Unlock()
	goodReq := validReq
	goodReq.Flags = binaryOrderFlagHasExtras
	goodReq.AuthToken = "valid-updated-token"
	goodFrame := append(rtx5tcp.EncodeBinaryOrderFastReq(goodReq), 0x03, 0x00, 0x18, 0x01, 0x02)
	httpStatus, resp := postBinaryOrder(goodFrame)
	if httpStatus != http.StatusOK || resp.Status != 503 || resp.ErrorCode != "TCP_TUNNEL_DISCONNECTED" {
		t.Fatalf("expected valid request to reach dispatch (HTTP 200, resp 503 TCP_TUNNEL_DISCONNECTED), got HTTP %d resp status=%d code=%s", httpStatus, resp.Status, resp.ErrorCode)
	}
	if got := dc.getCachedOrderAuthToken(); got != "valid-updated-token" {
		t.Fatalf("expected cachedOrderAuthToken=%q after valid request, got %q", "valid-updated-token", got)
	}
}
