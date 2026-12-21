import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { scanContract, __setTestAdapters, __resetTestAdapters } from '../src/scanner.js';
import { __setPretradeTestAdapters, __resetPretradeTestAdapters } from '../src/pretrade.js';
import { server } from '../src/server.js';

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
  const base = Buffer.alloc(166);
  base.writeUInt32LE(0, 0); // no mint authority
  base.writeBigUInt64LE(1000n, 36);
  base[44] = 6;
  base.writeUInt32LE(0, 46); // no freeze authority
  base[165] = 1; // account type: mint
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

test.afterEach(() => { __resetTestAdapters(); __resetPretradeTestAdapters(); });

test('does not turn a missing source result into verified source', async () => {
  __setTestAdapters({ provider: fakeProvider(), fetch: sourceFetch() });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.ok, true);
  assert.equal(result.verification.verified, false);
  assert.equal(result.summary.pass, false);
});

test('unverified bytecode still reports selector signals as heuristics and remains unknown', async () => {
  __setTestAdapters({ provider: fakeProvider({ code: '0x63' + '40c10f19' }), fetch: sourceFetch() });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000006' });
  const mint = result.findings.find(item => item.id === 'owner-mint');
  assert.equal(result.verification.verified, false);
  assert.equal(mint.status, 'flagged');
  assert.equal(mint.certainty, 'heuristic');
  assert.equal(result.securityStatus, 'unknown');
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
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'RPC_ERROR');
  assert.equal(result.summary, undefined);
});

test('Token-2022 permanent delegate is a high-risk finding', async () => {
  const account = { owner: 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', executable: false, lamports: 1, data: [token2022Mint({ permanentDelegate: true }), 'base64'] };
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
  assert.equal((await scanContract({ chainId: '__proto__', address: '0x0' })).error.code, 'UNSUPPORTED_CHAIN');
  assert.equal((await scanContract({ chainId: '1', address: 'bad' })).error.code, 'INVALID_ADDRESS');
});

test('scan cache reuses successful results and expires after 45 seconds', async () => {
  let currentTime = 1000; let providerCalls = 0;
  __setTestAdapters({ provider: () => { providerCalls += 1; return fakeProvider()(); }, fetch: sourceFetch(), clock: () => currentTime });
  const args = { chainId: '1', address: '0x0000000000000000000000000000000000000001' };
  const first = await scanContract(args);
  const second = await scanContract(args);
  assert.equal(first.ok, true);
  assert.deepEqual(second, first);
  assert.equal(providerCalls, 1);
  currentTime += 45_000;
  await scanContract(args);
  assert.equal(providerCalls, 2);
});

test('RPC errors are not cached and the next configured URL is tried', async () => {
  const previous = process.env.RPC_ETHEREUM;
  process.env.RPC_ETHEREUM = 'https://fake.invalid/primary,https://fake.invalid/backup';
  const calls = [];
  __setTestAdapters({ provider: (rpc) => { calls.push(rpc); return rpc.endsWith('primary') ? fakeProvider({ storageError: true })() : fakeProvider()(); }, fetch: sourceFetch() });
  try {
    const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000002' });
    assert.equal(result.ok, true);
    assert.deepEqual(calls, ['https://fake.invalid/primary', 'https://fake.invalid/backup']);
  } finally {
    if (previous === undefined) delete process.env.RPC_ETHEREUM; else process.env.RPC_ETHEREUM = previous;
  }
});

test('failed RPC results are never cached', async () => {
  const previous = process.env.RPC_ETHEREUM;
  process.env.RPC_ETHEREUM = 'https://fake.invalid/only';
  let providerCalls = 0;
  __setTestAdapters({ provider: () => { providerCalls += 1; return fakeProvider({ storageError: true })(); }, fetch: sourceFetch() });
  try {
    const args = { chainId: '1', address: '0x0000000000000000000000000000000000000003' };
    const first = await scanContract(args);
    const second = await scanContract(args);
    assert.equal(first.ok, false);
    assert.equal(first.error.code, 'RPC_ERROR');
    assert.equal(second.error.code, 'RPC_ERROR');
    assert.equal(providerCalls, 2);
  } finally {
    if (previous === undefined) delete process.env.RPC_ETHEREUM; else process.env.RPC_ETHEREUM = previous;
  }
});

test('ownership finding reports active owner and renounced zero address', async () => {
  const ownerWord = `0x${'00'.repeat(12)}${'22'.repeat(20)}`;
  __setTestAdapters({
    provider: () => ({
      async getStorage() { return ZERO; },
      async call({ data, to }) { return data === '0x8da5cb5b' && !to.endsWith('5') ? ownerWord : ZERO; },
      async getBlockNumber() { return 123; },
      async getCode() { return '0x638da5cb5b'; }
    }),
    fetch: sourceFetch()
  });
  const active = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000004' });
  assert.equal(active.findings.find(item => item.id === 'ownership').evidence.status, 'active');
  assert.equal(active.findings.find(item => item.id === 'ownership').status, 'flagged');
  const renounced = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000005' });
  assert.equal(renounced.findings.find(item => item.id === 'ownership').evidence.status, 'renounced');
  assert.equal(renounced.findings.find(item => item.id === 'ownership').status, 'not_detected');
});

test('health scan probe returns the expected 200 JSON without contacting RPC', async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/health/scan-probe`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, validation: 'UNSUPPORTED_CHAIN' });
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

test('scan timeout produces a structured result within the global limit', async () => {
  __setTestAdapters({ provider: fakeProvider(), fetch: async () => new Promise(() => {}) });
  const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'SCAN_TIMEOUT');
});

test('POST /v1/pretrade returns the dedicated evidence-first screening response', async () => {
  __setPretradeTestAdapters({
    scan: async () => ({ ok: true, chain: 'Ethereum', chainId: '1', address: '0x0000000000000000000000000000000000000001', blockNumber: 123, findings: [] }),
    simulate: async ({ blockNumber }) => ({ status: 'sell_succeeded', forkBlockNumber: blockNumber, localFork: true, transactionBroadcast: false })
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(`http://127.0.0.1:${server.address().port}/v1/pretrade`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chainId: '1', contractAddress: '0x0000000000000000000000000000000000000001' })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.mode, 'pretrade');
    assert.equal(body.tradeSimulation.status, 'sell_succeeded');
    assert.equal(body.assessment.safetyClaim, false);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
});

after(() => __resetTestAdapters());

for (const match of ['match', 'exact_match']) {
  test(`accepts a Sourcify ${match} result and explains it`, async () => {
    __setTestAdapters({ provider: fakeProvider(), fetch: async (url) => url.includes('sourcify.dev') ? response({ match, runtimeMatch: match }) : response({}, 404) });
    const result = await scanContract({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
    assert.equal(result.verification.verified, true);
    assert.match(result.summary.headline, /not a safety guarantee/);
    assert.equal(typeof result.summary.nextStep, 'string');
  });
}
