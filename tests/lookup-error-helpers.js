// Errors in the lookup of named references (face-names-kernel.js reportLookupError): an exception there never changes what a
// reference resolves to (the strict rule, or today's guard), so without these checks a fault in a lookup would pass for an item still
// where it was stored.
import assert from 'node:assert/strict';
import { afterEach } from 'node:test';
import { lookupErrors } from '../src/face-names-kernel.js';

// The lookup errors reported since the last call (or since the start): { count, messages }; clears them.
export function takeLookupErrors() {
  const taken = { count: lookupErrors.count, messages: [...lookupErrors.messages] };
  lookupErrors.count = 0;
  lookupErrors.messages.length = 0;
  return taken;
}

// Fails every test of the file in which a lookup threw that the test did not take (takeLookupErrors) itself.
export function failOnLookupErrors() {
  afterEach(() => {
    const { count, messages } = takeLookupErrors();
    assert.equal(count, 0, `unexpected error in the lookup of a named reference:\n${messages.join('\n')}`);
  });
}
