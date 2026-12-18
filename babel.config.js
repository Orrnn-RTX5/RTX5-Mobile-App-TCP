module.exports = function (api) {
  api.cache.using(
    () => `${process.env.NODE_ENV ?? ''}:${process.env.RTX5_MINIFY_WEBVIEW_STRINGS ?? ''}`,
  );
  return {
    presets: [
      [
        'babel-preset-expo',
        {
          // babel-preset-expo@58 auto-registers react-native-worklets/plugin by default.
          // Disable preset auto-registration so 'react-native-reanimated/plugin' below
          // (which re-exports react-native-worklets/plugin) loads strictly once.
          worklets: false,
          reanimated: false,
        },
      ],
    ],
    plugins: [
      require.resolve('./scripts/babel-plugin-minify-webview-strings'),
      'react-native-reanimated/plugin',
    ],
  };
};
