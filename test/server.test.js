import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { scanContract, __setTestAdapters, __resetTestAdapters } from '../src/scanner.js';

const ZERO = `0x${'00'.repeat(32)}`;
const IMPLEMENTATION = `0x${'11'.repeat(20)}`;
const IMPLEMENTATION_WORD = `0x${'00'.repeat(12)}${'11'.repeat(20)}`;

function response(body, status = 200) { return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(body), json: async () => body }; }
function sourceFetch(body = {}, status = 404) {
  return async (url) => url.includes('/api/v2/smart-contracts/') ? response(body, status) : response({}, 404);
}
function fakeProvider({ code = '0x6000', implementation = null, storageError = false, delay = 0 } = {}) {
  return () => ({
    async getStorage(_address, slot) { if (storageError) throw new Error('storage_failed'); return implementation && slot.startsWith('0x3608') ? IMPLEMENTATION_WORD : ZERO; },
    async call() { return ZERO; },
    async getBlockNumber() { return 123; },
    async getCode(address) { return implementation && address.toLowerCase() === IMPLEMENTATION.toLowerCase() ? code : implementation ? '0x6000' : code; },
    ...(delay ? { async getStorage() { await new Promise(resolve => setTimeout(resolve, delay)); return ZERO; } } : {})
  });
}

function token2022Mint({ permanentDelegate = false } = {}) {
  const base = Buffer.alloc(82);
  base.writeUInt32LE(0, 0); // no mint authority
  base.writeBigUInt64LE(1000n, 36);
  base[44] = 6;
  base.writeUInt32LE(0, 46); // no freeze authority
  const extension = permanentDelegate ? Buffer.from([12, 0, 32, 0, ...new Array(32).fill(1)]) : Buffer.alloc(0);
  return Buffer.concat([base, extension]).toString('base64');
}

function solanaFetch(account) {
  return async (_url, options) => {
    const request = JSON.parse(options.body);
    if (request.method === 'getSlot') return response({ result: 999 });
    return response({ result: { context: { slot: 999 }, value: account } });
  };
}

test.afterEach(() => __resetTestAdapters());

test('does not turn a missing source result into verified source', async () => {
  __setTestAdapters({ provider: fakeProvider(), fetch: sourceFetch() });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.ok, true);
  assert.equal(result.verification.verified, false);
  assert.equal(result.summary.pass, false);
});

test('verified source is required before heuristic findings can pass', async () => {
  __setTestAdapters({ provider: fakeProvider({ code: '0x63' + '8456cb59' }), fetch: sourceFetch({ is_verified: true, source_code: 'contract C {}' }, 200) });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.verification.verified, true);
  assert.equal(result.findings.find(item => item.id === 'pausable').status, 'flagged');
  assert.equal(result.summary.pass, false);
});

test('selectors are read from PUSH4 opcodes, not arbitrary bytecode text', async () => {
  __setTestAdapters({ provider: fakeProvider({ code: '0x60' + '8456cb59' }), fetch: sourceFetch({ is_verified: true, source_code: 'contract C {}' }, 200) });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.findings.find(item => item.id === 'pausable').status, 'not_detected');
  assert.equal(result.findings.find(item => item.id === 'owner-fee').status, 'not_detected');
});

test('resolved proxies are always flagged upgradeable and implementation is analyzed', async () => {
  __setTestAdapters({ provider: fakeProvider({ implementation: true, code: '0x63' + '8456cb59' }), fetch: sourceFetch({ is_verified: true, source_code: 'contract Impl {}' }, 200) });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.proxy.kind, 'eip1967');
  assert.equal(result.proxy.implementation, IMPLEMENTATION);
  assert.equal(result.findings.find(item => item.id === 'upgradeable').status, 'flagged');
});

test('storage failures never become direct contracts', async () => {
  __setTestAdapters({ provider: fakeProvider({ storageError: true }), fetch: sourceFetch() });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.summary.pass, false);
  assert.equal(result.summary.passReason, 'proxy_unresolved');
  assert.equal(result.proxy.kind, 'resolution_failed');
});

test('Token-2022 permanent delegate is a high-risk finding', async () => {
  const account = { owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxEb', executable: false, lamports: 1, data: [token2022Mint({ permanentDelegate: true }), 'base64'] };
  __setTestAdapters({ fetch: solanaFetch(account) });
  const result = await scanContract({ chainId: 'solana-mainnet', address: 'So11111111111111111111111111111111111111112' });
  assert.equal(result.token.standard, 'Token-2022');
  assert.equal(result.findings.find(item => item.id === 'token-2022-permanent-delegate').status, 'present');
  assert.equal(result.summary.pass, false);
});

test('Solana token accounts are not interpreted as mints', async () => {
  const raw = Buffer.alloc(165); raw[108] = 1;
  const account = { owner: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', executable: false, lamports: 1, data: [raw.toString('base64'), 'base64'] };
  __setTestAdapters({ fetch: solanaFetch(account) });
  const result = await scanContract({ chainId: 'solana-mainnet', address: 'So11111111111111111111111111111111111111112' });
  assert.equal(result.account.accountType, 'token_account');
  assert.equal(result.token, undefined);
  assert.equal(result.findings.some(item => item.id === 'solana-mint-authority'), false);
});

test('unsupported and malformed addresses remain client errors', async () => {
  assert.equal((await scanContract({ chainId: '999', address: '0x0' })).error.code, 'UNSUPPORTED_CHAIN');
  assert.equal((await scanContract({ chainId: '1', address: 'bad' })).error.code, 'INVALID_ADDRESS');
});

test('scan timeout produces a structured result', async () => {
  __setTestAdapters({ provider: fakeProvider({ delay: 9000 }), fetch: sourceFetch() });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'SCAN_TIMEOUT');
});

after(() => __resetTestAdapters());
