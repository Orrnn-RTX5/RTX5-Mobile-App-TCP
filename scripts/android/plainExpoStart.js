const path = require('node:path');
const { normalizeStartArgs } = require('../expoStartOptions');

function normalizeExpoStartCommandArgv(argv) {
  if (!Array.isArray(argv) || argv[0] !== 'start') return argv;
  return ['start', ...normalizeStartArgs(argv.slice(1))];
}

function configureExpoGoStartEnvironment(argv, cwd, projectRoot, env, sdkVersion) {
  if (path.resolve(cwd) !== path.resolve(projectRoot) || argv[0] !== 'start') return;
  const normalizedArgv = normalizeExpoStartCommandArgv(argv);
  if (!normalizedArgv.some((arg) => arg === '--go' || arg === '-g')) return;
  if (normalizedArgv.some((arg) => ['--dev-client', '-d', '--web', '-w'].includes(arg))) return;
  // Explicit --go bypasses the launcher below, but still needs the Expo Go
  // runtime. Otherwise serving its manifest computes the native fingerprint.
  env.RTX5_FORCE_RUNTIME_VERSION ||= `exposdk:${sdkVersion}`;
}

function getPlainExpoStartArgs(argv, cwd, projectRoot) {
  if (path.resolve(cwd) !== path.resolve(projectRoot) || argv[0] !== 'start') return null;
  const normalizedArgv = normalizeExpoStartCommandArgv(argv);
  // Explicit runtimes and other platforms retain the unmodified Expo CLI.
  // In particular, the USB launcher's child uses --go, preventing recursion.
  if (normalizedArgv.some((arg) => ['--go', '-g', '--dev-client', '-d', '--web', '-w', '--ios', '-i', '--help', '-h'].includes(arg))) return null;
  // A positional project path is Expo's responsibility. Forward only options
  // supported by the existing launcher, including their values.
  const valueOptions = new Set(['--port', '-p', '--host', '-m', '--max-workers', '--scheme', '--private-key-path']);
  for (let index = 1; index < normalizedArgv.length; index += 1) {
    if (valueOptions.has(normalizedArgv[index])) { index += 1; continue; }
    if (normalizedArgv[index] === '--tunnel' && ['expo', 'ngrok'].includes(normalizedArgv[index + 1])) {
      index += 1;
      continue;
    }
    if (!normalizedArgv[index].startsWith('-')) return null;
  }
  const aliases = { '-p': '--port', '-m': '--host', '-a': '--android', '-c': '--clear' };
  const args = normalizedArgv.slice(1).map((arg) => aliases[arg] || arg);
  const hasHost = args.some((arg) => ['--lan', '--localhost', '--tunnel', '--host'].includes(arg)
    || arg.startsWith('--host=')
    || arg.startsWith('--tunnel='));
  // Match Expo's LAN default so plain startup does not depend on ngrok.
  return ['--go', ...(hasHost ? [] : ['--lan']), ...args];
}

function routePlainExpoStart(projectRoot) {
  const rawArgv = process.argv.slice(2);
  const inProjectStart = path.resolve(process.cwd()) === path.resolve(projectRoot) && rawArgv[0] === 'start';
  const normalizedArgv = inProjectStart ? normalizeExpoStartCommandArgv(rawArgv) : rawArgv;
  if (inProjectStart) {
    process.argv = [...process.argv.slice(0, 2), ...normalizedArgv];
  }
  configureExpoGoStartEnvironment(normalizedArgv, process.cwd(), projectRoot,
    process.env, `${require('expo/package.json').version.split('.')[0]}.0.0`);
  const args = getPlainExpoStartArgs(normalizedArgv, process.cwd(), projectRoot);
  if (!args) return false;
  const launcher = path.join(projectRoot, 'scripts/android/start-dev-client-usb.js');
  process.argv = [process.execPath, launcher, ...args];
  console.log('[expo:start] Starting Expo Go with a terminal QR code.');
  require(launcher);
  return true;
}

module.exports = { getPlainExpoStartArgs, routePlainExpoStart, configureExpoGoStartEnvironment };
