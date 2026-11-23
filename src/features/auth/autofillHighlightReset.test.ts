import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import {
  ANDROID_EMPTY_AUTOFILL_SHIELD_OPACITY,
  AUTOFILL_HIGHLIGHT_RESET_DELAY_MS,
  createAutofillHighlightResetController,
  shouldClearAutofillHighlight,
} from './autofillHighlightReset';

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

function createFakeTimers() {
  let nextId = 1;
  const scheduled = new Map<number, { delayMs: number; callback: () => void }>();

  return {
    timers: {
      setTimeout: (callback: () => void, delayMs: number) => {
        const id = nextId++;
        scheduled.set(id, { delayMs, callback });
        return id as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: (handle: ReturnType<typeof setTimeout>) => {
        scheduled.delete(handle as unknown as number);
      },
    },
    pendingCount: () => scheduled.size,
    runAll: () => {
      const entries = Array.from(scheduled.entries());
      scheduled.clear();
      for (const [, entry] of entries) {
        entry.callback();
      }
    },
  };
}

test('shouldClearAutofillHighlight detects OS saved-password autofill without firing on normal typing', () => {
  // Normal single-character typing and edits must never remount the input.
  assert.equal(shouldClearAutofillHighlight('', 'a'), false);
  assert.equal(shouldClearAutofillHighlight('a', 'ab'), false);
  assert.equal(shouldClearAutofillHighlight('10045', '100456'), false);
  assert.equal(shouldClearAutofillHighlight('1245', '12345'), false);
  assert.equal(shouldClearAutofillHighlight('abcd', 'abXd'), false);

  // Backspace, clearing, and deleting selections must never remount the input.
  assert.equal(shouldClearAutofillHighlight('100456', '10045'), false);
  assert.equal(shouldClearAutofillHighlight('100456', ''), false);
  assert.equal(shouldClearAutofillHighlight('100456', '10'), false);
  assert.equal(shouldClearAutofillHighlight('100456', '9'), false);

  // Saved-password autofill (from empty, partial prefix, full replace, or identical re-fill) must reset.
  assert.equal(shouldClearAutofillHighlight('', '100456'), true);
  assert.equal(shouldClearAutofillHighlight('', 'Pass@123'), true);
  assert.equal(shouldClearAutofillHighlight('', 'ab'), true);
  assert.equal(shouldClearAutofillHighlight('10', '100456'), true);
  assert.equal(shouldClearAutofillHighlight('111111', '222222'), true);
  assert.equal(shouldClearAutofillHighlight('OldPass1', 'NewPass2'), true);
  assert.equal(shouldClearAutofillHighlight('Pass@123', 'Pass@123'), true);
});

test('controller resets immediately at default 0ms delay and batches paired autofill when deferred', () => {
  const immediateResets: string[][] = [];
  const immediate = createAutofillHighlightResetController<'identity' | 'password'>({
    fields: ['identity', 'password'],
    onResetFields: (fields) => immediateResets.push(fields),
  });

  // Default 0ms mode commits synchronously on the autofilled onChangeText tick.
  assert.equal(AUTOFILL_HIGHLIGHT_RESET_DELAY_MS, 0);
  assert.equal(immediate.handleChange('identity', '100456'), true);
  assert.deepEqual(immediateResets, [['identity']]);
  assert.equal(immediate.handleChange('password', 'Secret@123'), true);
  assert.deepEqual(immediateResets, [['identity'], ['password', 'identity']]);

  // Deferred mode (explicit delayMs > 0) batches paired autofill into one remount.
  const fake = createFakeTimers();
  const resets: string[][] = [];
  const controller = createAutofillHighlightResetController<'identity' | 'password'>({
    fields: ['identity', 'password'],
    delayMs: 80,
    onResetFields: (fields) => resets.push(fields),
    timers: fake.timers,
  });

  // Case 1: OS Password Manager fills both identity and password sequentially.
  assert.equal(controller.handleChange('identity', '100456'), true);
  assert.equal(controller.handleChange('password', 'Secret@123'), true);
  assert.equal(fake.pendingCount(), 1, 'paired autofill shares one debounced timer');
  assert.deepEqual(resets, []);

  fake.runAll();
  assert.deepEqual(resets, [['identity', 'password']]);

  // Case 2: User already typed identity manually, then selected saved password
  // so only password fired onChangeText while OS tinted both fields.
  resets.length = 0;
  controller.syncValues({ identity: '', password: '' });
  assert.equal(controller.handleChange('identity', '1'), false);
  assert.equal(controller.handleChange('identity', '10'), false);
  assert.equal(controller.handleChange('identity', '100'), false);
  assert.equal(fake.pendingCount(), 0);

  assert.equal(controller.handleChange('password', 'Secret@123'), true);
  assert.equal(fake.pendingCount(), 1);
  fake.runAll();
  assert.deepEqual(resets, [['password', 'identity']]);
});

test('manual typing cancels a pending remount, blur flushes immediately, and cancel cleans up', () => {
  const fake = createFakeTimers();
  const resets: string[][] = [];
  const controller = createAutofillHighlightResetController<'identity' | 'password'>({
    fields: ['identity', 'password'],
    delayMs: 80,
    onResetFields: (fields) => resets.push(fields),
    timers: fake.timers,
  });

  // Bulk fill followed immediately by manual 1-char edit cancels the remount.
  assert.equal(controller.handleChange('password', 'Secret@12'), true);
  assert.equal(fake.pendingCount(), 1);
  assert.equal(controller.handleChange('password', 'Secret@123'), false);
  assert.equal(fake.pendingCount(), 0);
  fake.runAll();
  assert.deepEqual(resets, []);

  // Blur on an autofilled field flushes immediately rather than waiting for the timer.
  controller.syncValues({ identity: '', password: '' });
  assert.equal(controller.handleChange('password', 'Secret@123'), true);
  assert.equal(controller.flush('identity'), false);
  assert.equal(controller.flush('password'), true);
  assert.equal(fake.pendingCount(), 0);
  assert.deepEqual(resets, [['password']]);

  // Cancel drops any pending remount (used on unmount / busy submit).
  resets.length = 0;
  controller.syncValues({ identity: '', password: '' });
  assert.equal(controller.handleChange('password', 'Secret@123'), true);
  controller.cancel();
  assert.equal(fake.pendingCount(), 0);
  fake.runAll();
  assert.deepEqual(resets, []);
});

test('credential forms wire useAutofillHighlightReset and Android empty-input shield to strip OS saved-password highlight shadows', () => {
  assert.ok(ANDROID_EMPTY_AUTOFILL_SHIELD_OPACITY > 0 && ANDROID_EMPTY_AUTOFILL_SHIELD_OPACITY <= 0.01);

  for (const path of [
    'src/features/auth/LoginAccountScreen.tsx',
    'src/features/auth/DemoAccountScreen.tsx',
    'src/features/settings/ChangePasswordSheet.tsx',
    'src/features/settings/BrokerDetailScreen.tsx',
    'app/login.tsx',
    'app/register.tsx',
  ]) {
    const source = readSource(path);
    assert.match(source, /useAutofillHighlightReset/, `${path} must wire autofill highlight reset`);
    assert.match(source, /enableEmptyShield:/, `${path} must enable Android empty-input autofill shield`);
    assert.match(source, /getFieldKey\(/, `${path} must bind dynamic TextInput keys to reset autofilled views`);
    assert.match(source, /getFieldShieldStyle\(/, `${path} must apply empty-input shield style on Android`);
    assert.match(source, /handleFieldChange\(/, `${path} must notify autofill reset on text changes`);
  }
});
