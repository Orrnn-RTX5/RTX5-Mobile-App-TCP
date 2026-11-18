module.exports = {
  ignorePaths: [
    'native/host-bridge/**',
  ],
  sourceSkips: [
    'PackageJsonAndroidAndIosScriptsIfNotContainRun',
    'ExpoConfigExtraSection',
  ],
  fileHookTransform: (source, chunk) => {
    if (
      source.type === 'file' &&
      typeof source.filePath === 'string' &&
      source.filePath.replace(/\\/g, '/').endsWith('android/app/build.gradle') &&
      typeof chunk === 'string'
    ) {
      return chunk.replace(/versionCode\s+\d+/g, 'versionCode 44');
    }
    if (source.type === 'contents' && source.id === 'expoConfig' && typeof chunk === 'string') {
      try {
        const parsed = JSON.parse(chunk);
        parsed.version = '1.1.64';
        if (parsed.ios && typeof parsed.ios === 'object') {
          parsed.ios.buildNumber = '1';
          if (parsed.ios.infoPlist && Array.isArray(parsed.ios.infoPlist.UIBackgroundModes)) {
            parsed.ios.infoPlist.UIBackgroundModes = [...new Set(parsed.ios.infoPlist.UIBackgroundModes)];
          }
        }
        if (parsed.android && typeof parsed.android === 'object') {
          delete parsed.android.versionCode;
          if (Array.isArray(parsed.android.permissions)) {
            parsed.android.permissions = [...new Set(parsed.android.permissions)];
          }
        }
        return JSON.stringify(parsed);
      } catch {
        return chunk;
      }
    }
    return chunk;
  },
};
