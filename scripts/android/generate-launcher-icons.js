/**
 * FILE: scripts/android/generate-launcher-icons.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Generates the Android launcher icons (`adaptiveIcon.foregroundImage` and
 *   legacy `android.icon`) directly from the existing iOS app icon defined in
 *   `app.json`.
 *   It scales the logo to fit inside Android's 66dp circular "safe zone" (out
 *   of 108dp total) so phone launchers that crop icons into circles, squircles,
 *   or teardrops never cut off the tips of the RTX5 logo. It also creates a
 *   rounded-square icon for older Android launchers.
 *
 * HOW TO RUN IT:
 *   node ./scripts/android/generate-launcher-icons.js
 *   (Run whenever the shared iOS source icon in `app.json` is updated.)
 *
 * WORDS USED:
 *   - Adaptive Icon: Android's two-layer icon format (separate foreground logo + solid background).
 *   - Safe zone (66dp of 108dp): central circle guaranteed never to be clipped by any launcher mask.
 *   - Anti-aliasing / coverage: smooth alpha transparency along rounded corners so edges are not jagged.
 */

const path = require('node:path');
const Jimp = require('jimp-compact');

// Resolve the app root folder two levels above `scripts/android/`.
const projectRoot = path.resolve(__dirname, '../..');

// Reads the square iOS icon, builds the Android adaptive foreground layer, and exports the rounded legacy icon.
async function main() {
  // Step 1: Load the shared square iOS source icon configured in `app.json`.
  const config = require('../../app.json').expo;
  const sourcePath = path.resolve(projectRoot, config.icon);
  const source = await Jimp.read(sourcePath);
  const { width, height, data } = source.bitmap;
  if (width !== height) throw new Error('The iOS source icon must be square.');

  // Step 2: Confirm the top-left background pixel matches `app.json`'s Android adaptive background color.
  // Reuse the actual iOS pixels; never redraw or modify the shared source.
  const background = Jimp.intToRGBA(source.getPixelColor(0, 0));
  const expectedBackground = Jimp.cssColorToHex(config.android.adaptiveIcon.backgroundColor);
  if (source.getPixelColor(0, 0) !== expectedBackground) {
    throw new Error('The Android background must match the iOS artwork.');
  }

  // Step 3: Measure how far the visible logo extends from the center pixel (`artworkRadius`).
  // Android's 108 dp layer has a guaranteed central 66 dp circular safe zone.
  // Fit the original artwork radially so the long X tips survive every mask.
  let artworkRadius = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const contrast = Math.max(
        Math.abs(data[index] - background.r),
        Math.abs(data[index + 1] - background.g),
        Math.abs(data[index + 2] - background.b),
      );
      if (contrast > 8) {
        artworkRadius = Math.max(
          artworkRadius,
          Math.hypot(x - (width - 1) / 2, y - (height - 1) / 2),
        );
      }
    }
  }
  if (!artworkRadius) throw new Error('No artwork found in the source icon.');

  // Step 4: Scale the source artwork to fit inside the 66/108 safe circle (with a 3px cushion) and save the foreground PNG.
  const safeRadius = (width * 66) / 108 / 2;
  const artworkSize = Math.floor(width * (safeRadius - 3) / artworkRadius);
  const offset = Math.floor((width - artworkSize) / 2);
  const foreground = new Jimp(width, height, 0x00000000);
  // Keep the source's matte and edge colors intact. Its dark square blends
  // exactly into the identical Android background, with no baked-in mask.
  foreground.composite(
    source.clone().resize(artworkSize, artworkSize, Jimp.RESIZE_BICUBIC),
    offset,
    offset,
  );
  await foreground.writeAsync(
    path.resolve(projectRoot, config.android.adaptiveIcon.foregroundImage),
  );

  // Step 5: Crop the standard 72/108 visible Android viewport and apply smooth 20% rounded corners for legacy launchers.
  // The user selected the rounded-square preview. Give legacy launchers
  // that exact composition and corner shape, without a wallpaper border.
  const viewport = Math.round(width * 72 / 108);
  const viewportInset = Math.floor((width - viewport) / 2);
  const visibleArtwork = new Jimp(viewport, viewport, expectedBackground);
  visibleArtwork.composite(
    foreground.clone().crop(viewportInset, viewportInset, viewport, viewport), 0, 0,
  );
  const selectedIcon = new Jimp(width, height, expectedBackground);
  selectedIcon.composite(
    visibleArtwork.resize(width, height, Jimp.RESIZE_BICUBIC),
    0,
    0,
  );

  // Compute per-pixel alpha transparency along the four rounded corners for crisp anti-aliased edges.
  const cornerRadius = width * 0.2;
  selectedIcon.scan(0, 0, width, height, (x, y, index) => {
    const cornerX = Math.max(cornerRadius, Math.min(width - cornerRadius, x + 0.5));
    const cornerY = Math.max(cornerRadius, Math.min(height - cornerRadius, y + 0.5));
    const coverage = Math.max(0, Math.min(1,
      cornerRadius + 0.5 - Math.hypot(x + 0.5 - cornerX, y + 0.5 - cornerY),
    ));
    selectedIcon.bitmap.data[index + 3] = Math.round(255 * coverage);
  });
  await selectedIcon.writeAsync(path.resolve(projectRoot, config.android.icon));
  console.log(`Android icons generated from the unchanged iOS icon (${artworkSize}px artwork canvas).`);
}

// Run the generator and surface any image/config errors with a non-zero exit code.
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
