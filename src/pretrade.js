import { createServer as createNetServer } from 'node:net';
import { createServer as createHttpServer } from 'node:http';
import { spawn } from 'node:child_process';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Contract, JsonRpcProvider, ZeroAddress, parseEther } from 'ethers';
import { scanContract, rpcEndpointsForChain } from './scanner.js';

const ETHEREUM_CHAIN_ID = '1';
const WETH = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2';
const UNISWAP_V2_FACTORY = '0x5C69bEe701ef814a2B6a3EDD4B1652CB9cc5aA6f';
const UNISWAP_V2_ROUTER = '0x7a250d5630B4cF539739dF2C5dAcb4c659F2488D';
const BUY_AMOUNT = parseEther('0.001');
const ANVIL_START_TIMEOUT_MS = 8_000;
const SIMULATION_TIMEOUT_MS = 20_000;
const SIMULATION_GAS_LIMIT = 1_500_000n;
const factoryAbi = ['function getPair(address tokenA,address tokenB) view returns (address pair)'];
const pairAbi = ['function getReserves() view returns (uint112 reserve0,uint112 reserve1,uint32 blockTimestampLast)'];
const tokenAbi = ['function balanceOf(address account) view returns (uint256)', 'function decimals() view returns (uint8)', 'function approve(address spender,uint256 amount) returns (bool)'];
const routerAbi = [
  'function swapExactETHForTokensSupportingFeeOnTransferTokens(uint amountOutMin,address[] calldata path,address to,uint deadline) payable',
  'function swapExactTokensForETHSupportingFeeOnTransferTokens(uint amountIn,uint amountOutMin,address[] calldata path,address to,uint deadline)'
];
const moduleRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const defaultAnvilWrapper = resolve(moduleRoot, 'node_modules/@foundry-rs/anvil/bin.mjs');
let scanImpl = scanContract;
let simulationImpl = runUniswapV2Simulation;
let activeForks = 0;
const forkWaiters = [];

function delay(ms) { return new Promise(resolveDelay => setTimeout(resolveDelay, ms)); }
async function acquireForkSlot() { if (activeForks === 0) { activeForks += 1; return; } await new Promise(resolveSlot => forkWaiters.push(resolveSlot)); activeForks += 1; }
function releaseForkSlot() { activeForks -= 1; const next = forkWaiters.shift(); if (next) next(); }
function cleanError(error) {
  const message = error?.shortMessage || error?.reason || error?.message || 'simulation_failed';
  return String(message).replace(/https?:\/\/\S+/g, '[rpc]').slice(0, 300);
}

async function availablePort() {
  const server = createNetServer();
  await new Promise((resolveListen, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolveListen);
  });
  const port = server.address().port;
  await new Promise((resolveClose, reject) => server.close(error => error ? reject(error) : resolveClose()));
  return port;
}

async function startLocalRpcProxy(urls, abortSignal) {
  const server = createHttpServer(async (req, res) => {
    if (req.method !== 'POST') { res.writeHead(405); res.end(); return; }
    const chunks = []; let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 5 * 1024 * 1024) { res.writeHead(413); res.end(); return; }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      for (const url of urls) {
        if (abortSignal.aborted) break;
        try {
          const upstream = await fetch(url, { method: 'POST', headers: { 'content-type': req.headers['content-type'] || 'application/json' }, body, signal: AbortSignal.any([abortSignal, AbortSignal.timeout(7_000)]) });
          if (!upstream.ok) continue;
          const payload = Buffer.from(await upstream.arrayBuffer());
          let decoded;
          try { decoded = JSON.parse(payload.toString('utf8')); } catch { continue; }
          const validResponse = item => item && typeof item === 'object' && !Array.isArray(item) && ('result' in item || 'error' in item);
          if (Array.isArray(decoded) ? !decoded.length || !decoded.every(validResponse) : !validResponse(decoded)) continue;
          res.writeHead(upstream.status, { 'content-type': upstream.headers.get('content-type') || 'application/json' });
          res.end(payload);
          return;
        } catch { /* Try the next configured read-only RPC URL. */ }
      }
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32000, message: 'Configured upstream RPC endpoints are unavailable.' } }));
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  await new Promise((resolveListen, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolveListen); });
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolveClose => { server.closeAllConnections(); server.close(() => resolveClose()); }) };
}

async function waitForAnvil(child, provider, getSpawnError = () => null) {
  const endAt = Date.now() + ANVIL_START_TIMEOUT_MS;
  while (Date.now() < endAt) {
    if (getSpawnError()) throw new Error('Anvil could not be started.');
    if (child.exitCode !== null) throw new Error('Anvil exited before its JSON-RPC endpoint became ready.');
    try {
      const chainId = await provider.send('eth_chainId', []);
      if (BigInt(chainId) === 1n) return;
    } catch { /* Anvil is not ready yet. */ }
    await delay(100);
  }
  throw new Error('Anvil did not become ready before the startup deadline.');
}

async function stopAnvil(child) {
  if (!child || child.exitCode !== null) return;
  if (!child.killed) child.kill('SIGTERM');
  await Promise.race([
    new Promise(resolveExit => child.once('exit', resolveExit)),
    delay(1_000).then(() => { if (child.exitCode === null && !child.killed) child.kill('SIGKILL'); })
  ]);
}

async function waitForReceipt(txPromise, provider) {
  const tx = await txPromise;
  await provider.send('evm_mine', []);
  const endAt = Date.now() + 3_000;
  let lastError;
  while (Date.now() < endAt) {
    try {
      const receipt = await provider.getTransactionReceipt(tx.hash);
      if (receipt) {
        if (receipt.status !== 1) throw Object.assign(new Error('Simulated transaction reverted.'), { code: 'SIM_TX_REVERTED' });
        return receipt;
      }
    } catch (error) {
      if (error.code === 'SIM_TX_REVERTED') throw error;
      lastError = error;
    }
    await delay(150);
  }
  throw Object.assign(new Error(lastError ? 'Local fork receipt lookup failed.' : 'Local fork transaction receipt was not available before the deadline.'), { code: lastError ? 'SIM_RPC_ERROR' : 'SIM_NO_RECEIPT' });
}

function isExecutionRevert(error) { return error?.code === 'SIM_TX_REVERTED' || error?.code === 'CALL_EXCEPTION' || /execution reverted/i.test(String(error?.shortMessage || error?.message || '')); }

export async function runUniswapV2Simulation({ address, blockNumber, rpcUrls = rpcEndpointsForChain(ETHEREUM_CHAIN_ID) }) {
  const urls = [...new Set((rpcUrls || []).filter(url => typeof url === 'string' && /^https?:\/\//i.test(url)))];
  if (!urls.length) return { status: 'unavailable', reason: 'No Ethereum read-only RPC endpoint is configured.' };

  let port; let child; let provider; let rpcProxy; let watchdog; let timedOut = false; let spawnError;
  const abortController = new AbortController();
  try {
    rpcProxy = await startLocalRpcProxy(urls, abortController.signal);
    port = await availablePort();
    const args = ['--host', '127.0.0.1', '--port', String(port), '--chain-id', ETHEREUM_CHAIN_ID, '--fork-url', rpcProxy.url, '--fork-block-number', String(blockNumber), '--accounts', '1', '--balance', '100', '--timeout', '7000', '--retries', '0'];
    const launch = process.env.ANVIL_BIN ? [process.env.ANVIL_BIN, args] : [process.execPath, [defaultAnvilWrapper, ...args]];
    const childEnv = { PATH: process.env.PATH || '/usr/local/bin:/usr/bin:/bin', HOME: process.env.HOME || '/tmp', TMPDIR: process.env.TMPDIR || '/tmp', RUST_LOG: 'error' };
    child = spawn(launch[0], launch[1], { cwd: moduleRoot, stdio: ['ignore', 'ignore', 'ignore'], env: childEnv });
    child.on('error', error => { spawnError = error; });
    watchdog = setTimeout(() => { timedOut = true; abortController.abort(); child?.kill('SIGKILL'); }, SIMULATION_TIMEOUT_MS);
    provider = new JsonRpcProvider(`http://127.0.0.1:${port}`, 1, { staticNetwork: true });
    await waitForAnvil(child, provider, () => spawnError);

    const factory = new Contract(UNISWAP_V2_FACTORY, factoryAbi, provider);
    const pairAddress = await factory.getPair(address, WETH);
    if (!pairAddress || pairAddress.toLowerCase() === ZeroAddress.toLowerCase()) {
      return { status: 'no_supported_pair', venue: 'Uniswap V2', quoteAsset: WETH, forkBlockNumber: Number(blockNumber), localFork: true, transactionBroadcast: false, reason: 'No Uniswap V2 WETH pair was found at the scan block; other venues and pairs were not tested.' };
    }

    const pair = new Contract(pairAddress, pairAbi, provider);
    const reserves = await pair.getReserves();
    if (reserves.reserve0 === 0n || reserves.reserve1 === 0n) {
      return { status: 'no_liquidity', venue: 'Uniswap V2', pairAddress, quoteAsset: WETH, forkBlockNumber: Number(blockNumber), localFork: true, transactionBroadcast: false, reason: 'The selected pair reported a zero reserve at the scan block.' };
    }

    const accounts = await provider.send('eth_accounts', []);
    if (!Array.isArray(accounts) || !accounts[0]) throw new Error('Anvil did not expose a local test account.');
    const trader = accounts[0];
    const signer = await provider.getSigner(trader);
    const token = new Contract(address, tokenAbi, signer);
    const router = new Contract(UNISWAP_V2_ROUTER, routerAbi, signer);
    const deadline = BigInt(Math.floor(Date.now() / 1000) + 600);
    const beforeBuy = await token.balanceOf(trader);

    try {
      await waitForReceipt(router.swapExactETHForTokensSupportingFeeOnTransferTokens(0n, [WETH, address], trader, deadline, { value: BUY_AMOUNT, gasLimit: SIMULATION_GAS_LIMIT }), provider);
    } catch (error) {
      if (timedOut) return { status: 'timeout', localFork: true, transactionBroadcast: false, reason: 'The local fork simulation exceeded its time limit.' };
      if (!isExecutionRevert(error)) return { status: 'unavailable', localFork: true, transactionBroadcast: false, reason: cleanError(error) };
      return { status: 'buy_reverted', venue: 'Uniswap V2', router: UNISWAP_V2_ROUTER, pairAddress, quoteAsset: WETH, buyAmountWei: BUY_AMOUNT.toString(), forkBlockNumber: Number(blockNumber), localFork: true, transactionBroadcast: false, reason: cleanError(error) };
    }

    const afterBuy = await token.balanceOf(trader);
    const acquired = afterBuy - beforeBuy;
    if (acquired === 0n) return { status: 'buy_succeeded_zero_tokens', venue: 'Uniswap V2', router: UNISWAP_V2_ROUTER, pairAddress, quoteAsset: WETH, buyAmountWei: BUY_AMOUNT.toString(), forkBlockNumber: Number(blockNumber), localFork: true, transactionBroadcast: false, tokensReceivedRaw: '0', reason: 'The simulated buy completed but the test account received no tokens; sellability could not be tested.' };

    try {
      await waitForReceipt(token.approve(UNISWAP_V2_ROUTER, acquired, { gasLimit: 250_000n }), provider);
    } catch (error) {
      if (timedOut) return { status: 'timeout', localFork: true, transactionBroadcast: false, reason: 'The local fork simulation exceeded its time limit.' };
      if (!isExecutionRevert(error)) return { status: 'unavailable', localFork: true, transactionBroadcast: false, reason: cleanError(error) };
      return { status: 'approval_reverted', venue: 'Uniswap V2', router: UNISWAP_V2_ROUTER, pairAddress, quoteAsset: WETH, buyAmountWei: BUY_AMOUNT.toString(), tokensReceivedRaw: acquired.toString(), forkBlockNumber: Number(blockNumber), localFork: true, transactionBroadcast: false, reason: cleanError(error) };
    }

    try {
      await waitForReceipt(router.swapExactTokensForETHSupportingFeeOnTransferTokens(acquired, 0n, [address, WETH], trader, deadline, { gasLimit: SIMULATION_GAS_LIMIT }), provider);
      return { status: 'sell_succeeded', venue: 'Uniswap V2', router: UNISWAP_V2_ROUTER, pairAddress, quoteAsset: WETH, buyAmountWei: BUY_AMOUNT.toString(), tokensReceivedRaw: acquired.toString(), forkBlockNumber: Number(blockNumber), localFork: true, transactionBroadcast: false, reason: 'The test account bought and sold on this route in a disposable local fork at the recorded block; this is not a safety guarantee.' };
    } catch (error) {
      if (timedOut) return { status: 'timeout', localFork: true, transactionBroadcast: false, reason: 'The local fork simulation exceeded its time limit.' };
      if (!isExecutionRevert(error)) return { status: 'unavailable', localFork: true, transactionBroadcast: false, reason: cleanError(error) };
      return { status: 'sell_reverted_after_buy', venue: 'Uniswap V2', router: UNISWAP_V2_ROUTER, pairAddress, quoteAsset: WETH, buyAmountWei: BUY_AMOUNT.toString(), tokensReceivedRaw: acquired.toString(), forkBlockNumber: Number(blockNumber), localFork: true, transactionBroadcast: false, reason: cleanError(error) };
    }
  } catch (error) {
    if (timedOut) return { status: 'timeout', localFork: Boolean(child), transactionBroadcast: false, reason: 'The local fork simulation exceeded its time limit.' };
    if (spawnError) return { status: 'unavailable', localFork: false, transactionBroadcast: false, reason: 'Anvil could not be started; install the bundled Anvil runtime or set ANVIL_BIN.' };
    return { status: 'unavailable', localFork: Boolean(child), transactionBroadcast: false, reason: cleanError(error) };
  } finally {
    clearTimeout(watchdog);
    abortController.abort();
    if (provider) provider.destroy();
    await stopAnvil(child);
    if (rpcProxy) await rpcProxy.close();
  }
}

function assessmentFor(contractScan, simulation) {
  const riskSignals = (contractScan?.findings || []).filter(item => item.status === 'flagged').map(({ id, label, certainty, reason, evidence }) => ({ id, label, certainty, reason, evidence }));
  if (simulation.status === 'sell_reverted_after_buy') {
    return { status: 'possible_sell_restriction', headline: 'Potential sell restriction observed on the tested route', basis: 'The simulated buy completed, but selling the received tokens reverted in the local fork. This is evidence for review, not proof of malicious intent.', riskSignals, safetyClaim: false };
  }
  if (simulation.status === 'sell_succeeded') {
    return { status: 'sell_succeeded_under_test_conditions', headline: 'Sell succeeded in this simulation', basis: 'The test account sold the purchased tokens on one route at one block and one trade size. Conditional restrictions, other routes, future state changes, and economic risks remain untested.', riskSignals, safetyClaim: false };
  }
  if (simulation.status === 'buy_succeeded_zero_tokens') {
    return { status: 'possible_buy_restriction_or_extreme_tax', headline: 'The simulated buy returned zero tokens', basis: 'This may indicate a severe transfer restriction or tax, but the sell path was not tested.', riskSignals, safetyClaim: false };
  }
  return { status: 'inconclusive', headline: 'No honeypot conclusion is available', basis: simulation.reason || 'The configured simulation did not complete a supported buy-and-sell test.', riskSignals, safetyClaim: false };
}

export async function pretradeScan(args = {}) {
  const contractScan = await scanImpl({ ...args, fresh: true });
  if (contractScan?.ok !== true) return contractScan;
  const chainId = String(args.chainId ?? args.network ?? '');
  let simulation;
  if (chainId !== ETHEREUM_CHAIN_ID) {
    simulation = { status: 'unsupported_chain', localFork: false, transactionBroadcast: false, reason: 'The local buy/sell simulation currently supports Ethereum mainnet Uniswap V2 only. The contract scan may cover other configured chains.' };
  } else if (!Number.isSafeInteger(contractScan.blockNumber) || contractScan.blockNumber <= 0) {
    simulation = { status: 'not_tested', localFork: false, transactionBroadcast: false, reason: 'The contract scan did not provide a reliable block number for a fixed-state simulation.' };
  } else {
    try {
      await acquireForkSlot();
      try { simulation = await simulationImpl({ address: contractScan.address, blockNumber: contractScan.blockNumber, rpcUrls: rpcEndpointsForChain(chainId) }); }
      finally { releaseForkSlot(); }
    } catch (error) {
      simulation = { status: 'unavailable', localFork: false, transactionBroadcast: false, reason: cleanError(error) };
    }
  }
  return {
    ok: true,
    mode: 'pretrade',
    service: 'contract-risk-scanner',
    chain: contractScan.chain,
    chainId: contractScan.chainId,
    address: contractScan.address,
    checkedAt: new Date().toISOString(),
    blockNumber: contractScan.blockNumber,
    contractScan,
    tradeSimulation: simulation,
    assessment: assessmentFor(contractScan, simulation)
  };
}

export function __setPretradeTestAdapters({ scan, simulate } = {}) {
  if (scan) scanImpl = scan;
  if (simulate) simulationImpl = simulate;
}

export function __resetPretradeTestAdapters() {
  scanImpl = scanContract;
  simulationImpl = runUniswapV2Simulation;
}
