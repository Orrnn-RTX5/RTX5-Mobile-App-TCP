const path = require('path');
const { getSentryExpoConfig } = require('@sentry/react-native/metro');

const config = getSentryExpoConfig(__dirname);

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const rootPattern = escapeRegExp(path.resolve(__dirname));

// Exclude non-runtime project folders, unit tests, and large root build binaries from
// Metro's file crawler & watcher so Windows cold starts and --clear rebuilds stay fast
// without ever blocking packages inside node_modules/.
const baseBlockList = Array.isArray(config.resolver?.blockList)
  ? config.resolver.blockList
  : config.resolver?.blockList
    ? [config.resolver.blockList]
    : [];

config.resolver = {
  ...config.resolver,
  blockList: [
    ...baseBlockList,
    new RegExp(`^${rootPattern}[\\\\/](?:android|dist|native|tests|scripts|reference-repos)[\\\\/]`),
    new RegExp(`^${rootPattern}[\\\\/](?:src|app)[\\\\/].*\\.(?:test|spec)\\.[jt]sx?$`),
    new RegExp(`^${rootPattern}[\\\\/][^\\\\/]+\\.(?:aab|apk|ipa|mp4|AAB|APK|IPA|MP4)$`),
  ],
};

// Enable Metro `inlineRequires` so off-screen routes, modals, retained hosts,
// and heavy chart/settings modules are evaluated lazily on first use instead
// of blocking cold app startup before the first Quotes screen paints.
// Bare side-effect imports (gesture-handler, installRuntimeConsole, reanimated)
// remain eager at module top as guaranteed by Metro's inline-requires transform.
const baseGetTransformOptions = config.transformer?.getTransformOptions;
config.transformer = {
  ...config.transformer,
  getTransformOptions: async (...args) => {
    const baseOptions = baseGetTransformOptions
      ? await baseGetTransformOptions(...args)
      : {};
    return {
      ...baseOptions,
      transform: {
        ...baseOptions?.transform,
        inlineRequires: true,
      },
    };
  },
};

module.exports = config;
