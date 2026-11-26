const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);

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
