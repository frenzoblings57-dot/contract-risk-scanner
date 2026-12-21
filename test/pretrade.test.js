import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { pretradeScan, __setPretradeTestAdapters, __resetPretradeTestAdapters } from '../src/pretrade.js';

afterEach(() => __resetPretradeTestAdapters());

function contractScan({ chainId = '1', blockNumber = 123, findings = [] } = {}) {
  return { ok: true, chain: chainId === '1' ? 'Ethereum' : 'Base', chainId, address: '0x0000000000000000000000000000000000000001', blockNumber, findings, verification: { verified: false, status: 'not_verified' } };
}

test('sell revert after a successful simulated buy is reported as possible sell restriction, not proof of malice', async () => {
  __setPretradeTestAdapters({
    scan: async () => contractScan({ findings: [{ id: 'owner-mint', label: 'Possible mint surface', status: 'flagged', certainty: 'heuristic', reason: 'Selector present.' }] }),
    simulate: async ({ blockNumber }) => ({ status: 'sell_reverted_after_buy', forkBlockNumber: blockNumber, localFork: true, transactionBroadcast: false, reason: 'execution reverted' })
  });
  const result = await pretradeScan({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.mode, 'pretrade');
  assert.equal(result.tradeSimulation.status, 'sell_reverted_after_buy');
  assert.equal(result.assessment.status, 'possible_sell_restriction');
  assert.equal(result.assessment.safetyClaim, false);
  assert.equal(result.assessment.riskSignals[0].id, 'owner-mint');
});

test('successful local sell is reported only for the tested conditions and never as safe', async () => {
  __setPretradeTestAdapters({
    scan: async () => contractScan(),
    simulate: async ({ blockNumber }) => ({ status: 'sell_succeeded', forkBlockNumber: blockNumber, localFork: true, transactionBroadcast: false })
  });
  const result = await pretradeScan({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.assessment.status, 'sell_succeeded_under_test_conditions');
  assert.equal(result.assessment.safetyClaim, false);
  assert.match(result.assessment.basis, /one route at one block/);
  assert.equal(result.tradeSimulation.transactionBroadcast, false);
});

test('chains other than Ethereum return an explicit unsupported simulation without invoking a fork', async () => {
  let called = false;
  __setPretradeTestAdapters({
    scan: async () => contractScan({ chainId: '8453' }),
    simulate: async () => { called = true; throw new Error('must not run'); }
  });
  const result = await pretradeScan({ chainId: '8453', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(called, false);
  assert.equal(result.tradeSimulation.status, 'unsupported_chain');
  assert.equal(result.assessment.status, 'inconclusive');
});

test('no reliable scan block prevents a simulation', async () => {
  let called = false;
  __setPretradeTestAdapters({
    scan: async () => contractScan({ blockNumber: null }),
    simulate: async () => { called = true; return { status: 'sell_succeeded' }; }
  });
  const result = await pretradeScan({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(called, false);
  assert.equal(result.tradeSimulation.status, 'not_tested');
  assert.equal(result.assessment.status, 'inconclusive');
});

test('fork runner errors become unavailable/inconclusive rather than safe', async () => {
  __setPretradeTestAdapters({ scan: async () => contractScan(), simulate: async () => { throw new Error('anvil missing'); } });
  const result = await pretradeScan({ chainId: '1', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(result.tradeSimulation.status, 'unavailable');
  assert.equal(result.assessment.status, 'inconclusive');
  assert.equal(result.assessment.safetyClaim, false);
});

test('pre-trade always requests a fresh contract scan', async () => {
  let fresh;
  __setPretradeTestAdapters({
    scan: async args => { fresh = args.fresh; return contractScan({ chainId: '8453' }); },
    simulate: async () => { throw new Error('unsupported chain must not simulate'); }
  });
  await pretradeScan({ chainId: '8453', address: '0x0000000000000000000000000000000000000001' });
  assert.equal(fresh, true);
});

test('local fork simulations are serialized even when pre-trade requests overlap', async () => {
  let active = 0;
  let maxActive = 0;
  __setPretradeTestAdapters({
    scan: async () => contractScan(),
    simulate: async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise(resolve => setTimeout(resolve, 15));
      active -= 1;
      return { status: 'sell_succeeded', localFork: true, transactionBroadcast: false };
    }
  });
  await Promise.all([
    pretradeScan({ chainId: '1', address: '0x0000000000000000000000000000000000000001' }),
    pretradeScan({ chainId: '1', address: '0x0000000000000000000000000000000000000002' })
  ]);
  assert.equal(maxActive, 1);
});
