package clientcore

import (
	"encoding/binary"

	rtx5tcp "rtx5-tcp-protocol"
)

const binaryOrderFlagHasExtras uint16 = 0x0400

// validateBinaryExtrasTrailer validates the TLV extras trailer ([uint16 LE len][tag(1), valLen(1), val...])
// matching binary_tcp_order_server.go decodeBinaryOrderExtrasInto bounds.
func validateBinaryExtrasTrailer(tail []byte) bool {
	if len(tail) < 2 {
		return false
	}
	extrasLen := int(binary.LittleEndian.Uint16(tail[0:2]))
	if extrasLen <= 0 || len(tail) != 2+extrasLen {
		return false
	}
	extras := tail[2:]
	pos := 0
	for pos < len(extras) {
		if pos+2 > len(extras) {
			return false
		}
		valLen := int(extras[pos+1])
		pos += 2
		if pos+valLen > len(extras) {
			return false
		}
		pos += valLen
	}
	return true
}

// resolveBinaryOrderPayloadEnd computes the canonical payload byte length (header + tokenLen + token + optional extras)
// for a 0x38 frame starting at offset 0. Returns (0, false) if binaryOrderFlagHasExtras is set without a valid TLV trailer.
func resolveBinaryOrderPayloadEnd(rawPayload []byte, baseLen int, flags uint16) (int, bool) {
	if baseLen < rtx5tcp.BinaryOrderFastReqHeaderSize+2 || baseLen > len(rawPayload) {
		return 0, false
	}
	if (flags & binaryOrderFlagHasExtras) == 0 {
		return baseLen, true
	}
	if !validateBinaryExtrasTrailer(rawPayload[baseLen:]) {
		return 0, false
	}
	return len(rawPayload), true
}

// buildTokenlessOrderPayload encodes the canonical 0x38 frame from hdr128, resolved tok, and optional TLV extras.
func buildTokenlessOrderPayload(dst *[]byte, hdr128 []byte, tok string, extras []byte) ([]byte, *[]byte) {
	tokLen := len(tok)
	totalLen := rtx5tcp.BinaryOrderFastReqHeaderSize + 2 + tokLen + len(extras)
	var rawPayload []byte
	var ownedPool *[]byte
	if dst != nil && cap(*dst) >= totalLen {
		rawPayload = (*dst)[:totalLen]
		ownedPool = dst
	} else {
		rawPayload = make([]byte, totalLen)
	}
	copy(rawPayload[:rtx5tcp.BinaryOrderFastReqHeaderSize], hdr128[:rtx5tcp.BinaryOrderFastReqHeaderSize])
	binary.LittleEndian.PutUint16(rawPayload[128:130], uint16(tokLen))
	copy(rawPayload[130:130+tokLen], tok)
	if len(extras) > 0 {
		copy(rawPayload[130+tokLen:], extras)
	}
	return rawPayload, ownedPool
}
