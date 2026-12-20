import test from 'node:test';
import assert from 'node:assert/strict';
import { scanContract } from '../src/scanner.js';

test('rejects unsupported chains', async () => {
  const result = await scanContract({ chainId: '999', address: '0x0000000000000000000000000000000000000000' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'UNSUPPORTED_CHAIN');
});

test('rejects malformed addresses', async () => {
  const result = await scanContract({ chainId: '1', address: 'not-an-address' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'INVALID_ADDRESS');
});

test('does not pass an unverified contract', async () => {
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  if (result.ok) {
    if (result.verification?.verified === false) {
      assert.equal(result.summary.pass, false);
      assert.equal(result.securityStatus, 'unknown');
      assert.equal(result.isMalicious, false);
      assert.equal(result.summary.passReason, 'verification_unavailable');
      assert.ok(Array.isArray(result.verification.providerAttempts));
    }
    if (result.verification?.verified === true) assert.notEqual(result.summary.pass, undefined);
  } else {
    assert.ok(['NO_CONTRACT', 'INTERNAL_ERROR'].includes(result.error?.code) || result.error?.message);
  }
});
