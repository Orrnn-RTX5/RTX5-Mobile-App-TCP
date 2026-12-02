package clientcore

import (
	"bytes"
	"encoding/binary"
	"testing"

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
