package main

import (
	"os"
	"runtime/debug"
	"strings"
	"sync"

	"rtx5-desktop-clients/clientcore"
	rtx5tcp "rtx5-tcp-protocol"
)

var bridgeOnce sync.Once

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func startMobileBridge(customDataDir string) {
	bridgeOnce.Do(func() {
		// Cap Go heap growth on mobile devices (iOS + Android) so the in-process bridge
		// stays lean (~8-24 MiB) and never contributes to iOS Jetsam or Android LMK kills.
		// GCPercent is 50 (not 25): a 25% GC target thrashes slow mobile CPUs under
		// TRIM_MEMORY_COMPLETE while SetMemoryLimit(24 MiB) below already caps the
		// total Go heap cleanly, so the tighter GC cadence bought no safety.
		debug.SetGCPercent(50)
		debug.SetMemoryLimit(24 << 20)

		dataDir := strings.TrimSpace(customDataDir)
		if dataDir == "" {
			dataDir = strings.TrimSpace(os.Getenv("RTX5_MOBILE_DATA_DIR"))
		}
		if dataDir != "" {
			_ = os.Setenv("RTX5_MOBILE_DATA_DIR", dataDir)
		}
		go clientcore.Run(clientcore.AppConfig{
			Kind:                 clientcore.KindMobile,
			WindowTitle:          "RTX5 Mobile Encrypted Binary TCP Bridge (:4443)",
			PeerRole:             rtx5tcp.RoleTraderTerminalClient,
			DefaultTargetTCP:     envOrDefault("RTX5_TARGET_TCP", "51.195.188.172:4443"),
			DefaultSuperAdminTCP: envOrDefault("RTX5_SUPERADMIN_TCP", "51.195.188.172:9100"),
			DefaultLocalAddr:     envOrDefault("RTX5_LOCAL_ADDR", "127.0.0.1:18404"),
			DefaultBrokerID:      envOrDefault("RTX5_BROKER_ID", "yo4x"),
			DefaultBrokerName:    envOrDefault("RTX5_BROKER_NAME", "yo4x"),
			HeadlessBridge:       true,
			DataDir:              dataDir,
		})
	})
}

func ensureMobileBridgeActive(customDataDir string) bool {
	if clientcore.EnsureMobileBridgeActive() {
		return true
	}
	startMobileBridge(customDataDir)
	return clientcore.EnsureMobileBridgeActive()
}

func suspendMobileBridge() {
	clientcore.SuspendMobileBridge()
}

func trimMobileBridgeMemory() {
	clientcore.TrimMobileBridgeMemory()
}

func main() {
	startMobileBridge("")
	select {}
}
