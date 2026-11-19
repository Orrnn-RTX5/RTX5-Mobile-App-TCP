/**
 * FILE: scripts/android/install-expo-go-54.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Utility script that downloads the Expo Go 54.0.8 Android APK from GitHub,
 *   removes any newer/incompatible Expo Go build from a USB-connected Android
 *   phone, and sideloads Expo Go 54.0.8 onto the phone using ADB.
 *
 * HOW TO RUN IT:
 *   node ./scripts/android/install-expo-go-54.js
 *   (Requires a Windows machine with the Android SDK installed and an Android
 *   phone connected over USB with USB Debugging turned on.)
 *
 * KEY ENVIRONMENT VARIABLES READ:
 *   - `LOCALAPPDATA`: locates `Android\Sdk\platform-tools\adb.exe`.
 *   - `TEMP`: folder where the downloaded APK file is temporarily saved.
 */

const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

// Hardcoded Windows ADB path, temporary APK save location, and official Expo Go 54 release URL.
const adbPath = path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk', 'platform-tools', 'adb.exe');
const targetApk = path.join(process.env.TEMP, 'Expo-Go-54.0.8.apk');
const downloadUrl = 'https://github.com/expo/expo-go-releases/releases/download/Expo-Go-54.0.8/Expo-Go-54.0.8.apk';

// Downloads the APK, uninstalls any conflicting Expo Go package, and installs 54.0.8 via ADB.
async function main() {
  // Step 1: Fetch the Expo Go APK binary from GitHub and write it to the temp folder.
  console.log('Downloading Expo Go 54.0.8 APK...');
  const res = await fetch(downloadUrl);
  if (!res.ok) throw new Error(`Download failed: ${res.statusText}`);
  const arrayBuffer = await res.arrayBuffer();
  fs.writeFileSync(targetApk, Buffer.from(arrayBuffer));
  console.log(`Downloaded ${targetApk} (${(fs.statSync(targetApk).size / 1024 / 1024).toFixed(2)} MB)`);

  // Step 2: Uninstall any existing Expo Go app (`host.exp.exponent`) so downgrading will not fail.
  console.log('Uninstalling incompatible Expo Go version 57 from phone...');
  try {
    execSync(`"${adbPath}" uninstall host.exp.exponent`, { stdio: 'inherit' });
  } catch (e) {
    console.log('Uninstall step finished.');
  }

  // Step 3: Install the downloaded APK (`-r` reinstall, `-d` allow version downgrade).
  console.log('Installing Expo Go 54.0.8 onto your phone (RMX3521)...');
  execSync(`"${adbPath}" install -r -d "${targetApk}"`, { stdio: 'inherit' });
  console.log('Successfully installed Expo Go 54.0.8 on your device!');
}

// Run the installer and exit with status 1 if download or ADB installation fails.
main().catch(err => {
  console.error(err);
  process.exit(1);
});
