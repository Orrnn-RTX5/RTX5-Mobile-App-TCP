// ============================================================================
// TEST FILE for accountCompanyName.ts
//
// WHAT A TEST FILE IS: small programs that call the real code with known inputs
// and check that the answer is what we expect. If someone breaks the code later,
// these tests fail and warn us.
//
// HOW TO READ IT:
// test('name', () => { ... }) = one test. The name says what must be true.
// assert.equal(actual, expected) = "actual must be equal to expected".
// ============================================================================
//
// "assert" = Node's built-in checking tool. "strict" means exact comparing.
import assert from 'node:assert/strict';

// "test" = Node's built-in function that defines one test.
import test from 'node:test';

// Bring in the two functions that we want to test.
import {
  humanizeBrokerId,
  resolveAccountCompanyName,
} from './accountCompanyName';

// TEST 1: when a real broker name exists, that name is used.
test('the directory broker_name wins when present', () => {
  // A real name is given, so the id is ignored.
  assert.equal(resolveAccountCompanyName('Trivanta Markets', 'trivanta-markets'), 'Trivanta Markets');

  // Extra spaces around the name are removed.
  assert.equal(resolveAccountCompanyName('  ORRNN  ', 'Orrnn'), 'ORRNN');
});

// TEST 2: when there is no broker name, the name is built from the broker id.
test('a session without a directory row falls back to its broker id', () => {
  // Name is undefined -> "orrnn-demo" becomes "Orrnn Demo".
  assert.equal(resolveAccountCompanyName(undefined, 'orrnn-demo'), 'Orrnn Demo');

  // Name is null -> the id is used.
  assert.equal(resolveAccountCompanyName(null, 'trivanta-markets'), 'Trivanta Markets');

  // Name is only spaces -> the id is used. The underscore becomes a space.
  assert.equal(resolveAccountCompanyName('   ', 'gta_broker'), 'Gta Broker');
});

// TEST 3: when both name and id are missing, the answer is null (show nothing).
test('no broker identity at all omits the line instead of a placeholder', () => {
  // Both are undefined.
  assert.equal(resolveAccountCompanyName(undefined, undefined), null);

  // Both are empty or only spaces.
  assert.equal(resolveAccountCompanyName('', '  '), null);

  // Both are null.
  assert.equal(resolveAccountCompanyName(null, null), null);
});

// TEST 4: humanizeBrokerId only tidies the id. It never invents new words.
test('humanizing keeps ids readable without inventing words', () => {
  // Dash becomes a space, and each word starts with a capital letter.
  assert.equal(humanizeBrokerId('achiever-financials'), 'Achiever Financials');

  // Underscore becomes a space.
  assert.equal(humanizeBrokerId('myprop_trade'), 'Myprop Trade');

  // An id that is already fine stays the same.
  assert.equal(humanizeBrokerId('Orrnn'), 'Orrnn');
});
