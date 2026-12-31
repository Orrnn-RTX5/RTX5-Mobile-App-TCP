import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

const REPO_ROOT = process.cwd();

function collectSourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', '.git', 'dist', 'android', 'ios', '.expo'].includes(entry.name)) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectSourceFiles(full, out);
    } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const AUTO_WORKLETIZED_REANIMATED_API_ALIAS_RE =
  /\b(useAnimatedStyle|useAnimatedProps|useDerivedValue|useAnimatedReaction|useFrameCallback|useAnimatedScrollHandler|withTiming|withSpring|withDelay|withSequence|withRepeat|runOnUI)\s+as\b/;

test('no app or src module aliases auto-workletized react-native-reanimated hooks/animations (prevents iOS Worklets UI-thread crash)', () => {
  const files = [
    ...collectSourceFiles(resolve(REPO_ROOT, 'app')),
    ...collectSourceFiles(resolve(REPO_ROOT, 'src')),
  ];

  const violations: string[] = [];
  for (const filePath of files) {
    const src = readFileSync(filePath, 'utf8');
    if (!src.includes('react-native-reanimated')) continue;
    const importMatches = src.match(/import\s+[\s\S]*?from\s+['"]react-native-reanimated['"]/g) ?? [];
    for (const imp of importMatches) {
      const aliasMatch = imp.match(AUTO_WORKLETIZED_REANIMATED_API_ALIAS_RE);
      if (aliasMatch) {
        violations.push(`${filePath}: aliases ${aliasMatch[1]} (${imp.replace(/\s+/g, ' ')})`);
      }
    }
  }

  assert.deepEqual(
    violations,
    [],
    `Aliasing Reanimated worklet hooks/functions bypasses react-native-worklets Babel auto-workletization and crashes iOS:\n${violations.join('\n')}`,
  );
});

test('ChartScreen.native.tsx keeps canonical Reanimated useAnimatedStyle/withTiming/withSpring unshadowed with explicit worklet directives on iOS & Android >= 103', () => {
  const chartScreen = readFileSync(
    resolve(REPO_ROOT, 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );
  const chartTradeFeature = readFileSync(
    resolve(REPO_ROOT, 'src/features/chart/components/ChartTradeFeature.tsx'),
    'utf8',
  );

  // Must not alias useAnimatedStyle or shadow canonical withTiming/withSpring with module-level ternaries.
  assert.doesNotMatch(chartScreen, /\buseReanimatedAnimatedStyle\b/);
  assert.doesNotMatch(chartScreen, /const withTiming\s*[:=]/);
  assert.doesNotMatch(chartScreen, /const withSpring\s*[:=]/);

  // Must import canonical workletized hooks/animations directly from react-native-reanimated.
  assert.match(
    chartScreen,
    /import\s*\{\s*runOnJS,\s*useAnimatedStyle,\s*withSpring,\s*withTiming,\s*\}\s*from\s*['"]react-native-reanimated['"]/,
  );

  // Every useAnimatedStyle call in ChartScreen.native.tsx must carry an explicit 'worklet'; directive.
  const animatedStyleCalls = [...chartScreen.matchAll(/useAnimatedStyle\(\(\)\s*=>\s*\{([\s\S]{0,120})/g)];
  assert.equal(animatedStyleCalls.length, 5, 'Expected 5 useAnimatedStyle hooks in ChartScreen.native.tsx');
  for (const [idx, match] of animatedStyleCalls.entries()) {
    assert.match(
      match[1],
      /^\s*'worklet';/,
      `useAnimatedStyle call #${idx + 1} in ChartScreen.native.tsx must start with an explicit 'worklet'; directive`,
    );
  }

  // Compatibility sheet copy in ChartTradeFeature must also use ChartAnimatedView.
  assert.doesNotMatch(
    chartTradeFeature,
    /sheet\.showHiddenInlineTradeSheet \?\s*\(\s*<Animated\.View/,
  );
});
