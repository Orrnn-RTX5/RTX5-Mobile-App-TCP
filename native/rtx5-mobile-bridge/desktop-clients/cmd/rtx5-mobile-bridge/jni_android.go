//go:build android && cgo

package main

/*
#include <jni.h>
#include <stdlib.h>

static inline const char* rtx5_get_utf(JNIEnv* env, jstring s) {
    if (env == NULL || s == NULL) return NULL;
    return (*env)->GetStringUTFChars(env, s, NULL);
}

static inline void rtx5_release_utf(JNIEnv* env, jstring s, const char* utf) {
    if (env != NULL && s != NULL && utf != NULL) {
        (*env)->ReleaseStringUTFChars(env, s, utf);
    }
}
*/
import "C"
import (
	"os"
	"time"
	"unsafe"

	"rtx5-desktop-clients/clientcore"
)

//export JNI_OnLoad
func JNI_OnLoad(vm *C.JavaVM, reserved unsafe.Pointer) C.jint {
	go func() {
		// Give MainApplication.onCreate() ample headroom to call
		// nativeStartRtx5Bridge(filesDir) so bridgeOnce.Do wins with persistent
		// storage (preserving client-config.json) instead of os.TempDir().
		time.Sleep(1500 * time.Millisecond)
		startMobileBridge(os.TempDir())
	}()
	return C.JNI_VERSION_1_6
}

//export Java_com_rtx5_app_MainApplication_nativeStartRtx5Bridge
func Java_com_rtx5_app_MainApplication_nativeStartRtx5Bridge(env *C.JNIEnv, thiz C.jobject, jDataDir C.jstring) {
	dir := ""
	cStr := C.rtx5_get_utf(env, jDataDir)
	if cStr != nil {
		dir = C.GoString(cStr)
		C.rtx5_release_utf(env, jDataDir, cStr)
	}
	startMobileBridge(dir)
}

//export Java_com_rtx5_app_MainApplication_nativeEnsureRtx5BridgeActive
func Java_com_rtx5_app_MainApplication_nativeEnsureRtx5BridgeActive(env *C.JNIEnv, thiz C.jobject, jDataDir C.jstring) C.jboolean {
	dir := ""
	cStr := C.rtx5_get_utf(env, jDataDir)
	if cStr != nil {
		dir = C.GoString(cStr)
		C.rtx5_release_utf(env, jDataDir, cStr)
	}
	if ensureMobileBridgeActive(dir) {
		return C.JNI_TRUE
	}
	return C.JNI_FALSE
}

//export Java_com_rtx5_app_MainApplication_nativeSuspendRtx5Bridge
func Java_com_rtx5_app_MainApplication_nativeSuspendRtx5Bridge(env *C.JNIEnv, thiz C.jobject) {
	suspendMobileBridge()
}

//export Java_com_rtx5_app_MainApplication_nativeTrimRtx5BridgeMemory
func Java_com_rtx5_app_MainApplication_nativeTrimRtx5BridgeMemory(env *C.JNIEnv, thiz C.jobject) {
	trimMobileBridgeMemory()
}

//export Java_com_rtx5_app_MainApplication_nativeNotifyRtx5NetworkChanged
func Java_com_rtx5_app_MainApplication_nativeNotifyRtx5NetworkChanged(env *C.JNIEnv, thiz C.jobject) {
	clientcore.NotifyMobileNetworkChanged()
}
