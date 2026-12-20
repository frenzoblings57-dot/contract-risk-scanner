import { JsonRpcProvider, getAddress, id as selectorHash } from 'ethers';

const EVM_CHAINS = {
  '1': { name: 'Ethereum', rpc: () => process.env.RPC_ETHEREUM || 'https://ethereum-rpc.publicnode.com', blockscout: 'https://eth.blockscout.com' },
  '56': { name: 'BNB Smart Chain', rpc: () => process.env.RPC_BSC || 'https://bsc-rpc.publicnode.com', blockscout: null },
  '8453': { name: 'Base', rpc: () => process.env.RPC_BASE || 'https://base-rpc.publicnode.com', blockscout: 'https://base.blockscout.com' },
  '42161': { name: 'Arbitrum One', rpc: () => process.env.RPC_ARBITRUM || 'https://arbitrum-one-rpc.publicnode.com', blockscout: 'https://arbitrum.blockscout.com' },
  '137': { name: 'Polygon', rpc: () => process.env.RPC_POLYGON || 'https://polygon-bor-rpc.publicnode.com', blockscout: 'https://polygon.blockscout.com' },
  '10': { name: 'OP Mainnet', rpc: () => process.env.RPC_OPTIMISM || 'https://optimism-rpc.publicnode.com', blockscout: 'https://optimism.blockscout.com' },
  '43114': { name: 'Avalanche C-Chain', rpc: () => process.env.RPC_AVALANCHE || 'https://avalanche-c-chain-rpc.publicnode.com', blockscout: null },
  '59144': { name: 'Linea', rpc: () => process.env.RPC_LINEA || 'https://linea-rpc.publicnode.com', blockscout: 'https://linea.blockscout.com' },
  '534352': { name: 'Scroll', rpc: () => process.env.RPC_SCROLL || 'https://scroll-rpc.publicnode.com', blockscout: 'https://scroll.blockscout.com' },
  '324': { name: 'zkSync Era', rpc: () => process.env.RPC_ZKSYNC || 'https://mainnet.era.zksync.io', blockscout: 'https://zksync.blockscout.com' },
  '4663': { name: 'Robinhood Chain', rpc: () => process.env.RPC_ROBINHOOD || 'https://rpc.mainnet.chain.robinhood.com', blockscout: 'https://robinhoodchain.blockscout.com' }
};
const SOLANA = { id: 'solana-mainnet', name: 'Solana', rpc: () => process.env.RPC_SOLANA || 'https://api.mainnet-beta.solana.com' };
const SUPPORTED_CHAINS = [...Object.keys(EVM_CHAINS), SOLANA.id];
const EIP1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const EIP1967_BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';
const LEGACY_ZEPPELIN_IMPLEMENTATION_SLOT = '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3';
const IMPLEMENTATION_SELECTOR = '0x5c60da1b';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxEb';
const TOKEN_2022_PERMANENT_DELEGATE = 12;
const MAX_SCAN_MS = 8000;
const MAX_CONCURRENT_SCANS = 4;
let activeScans = 0;
const waiters = [];
let providerFactory = (rpc, chainId) => new JsonRpcProvider(rpc, Number(chainId), { staticNetwork: true });
let fetchImpl = globalThis.fetch;

const SELECTORS = {
  owner: ['8da5cb5b', 'f2fde38b'],
  mint: ['40c10f19', 'a0712d68', selectorHash('mint(address)').slice(2, 10)],
  blacklist: ['f9f92be4', selectorHash('isBlacklisted(address)').slice(2, 10), selectorHash('blacklisted(address)').slice(2, 10)],
  pause: ['8456cb59', '3f4ba83a'],
  upgrade: ['3659cfe6', '4f1ef286'],
  fee: [
    selectorHash('setFee(uint256)').slice(2, 10),
    selectorHash('setFees(uint256,uint256)').slice(2, 10),
    selectorHash('setBuyFee(uint256)').slice(2, 10),
    selectorHash('setSellFee(uint256)').slice(2, 10),
    selectorHash('setTaxFeePercent(uint256)').slice(2, 10)
  ]
};

function finding(id, label, status, certainty, reason, evidence = {}) { return { id, label, status, certainty, reason, evidence }; }
function withTimeout(promise, ms = MAX_SCAN_MS) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(Object.assign(new Error('scan_timeout'), { code: 'SCAN_TIMEOUT' })), ms))]);
}
async function acquireScanSlot() { if (activeScans < MAX_CONCURRENT_SCANS) { activeScans += 1; return; } await new Promise(resolve => waiters.push(resolve)); activeScans += 1; }
function releaseScanSlot() { activeScans -= 1; const next = waiters.shift(); if (next) next(); }
async function boundedScan(fn) {
  await acquireScanSlot();
  try { return await withTimeout(fn()); }
  catch (error) { return { ok: false, error: { code: error?.code === 'SCAN_TIMEOUT' ? 'SCAN_TIMEOUT' : 'INTERNAL_ERROR', message: error?.code === 'SCAN_TIMEOUT' ? 'Scan exceeded the maximum time limit.' : 'The scan could not be completed.' } }; }
  finally { releaseScanSlot(); }
}

function addressFromStorage(value) {
  if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(value) || /^0x0+$/.test(value)) return null;
  try { return getAddress(`0x${value.slice(-40)}`); } catch { return null; }
}
function extractPushedSelectors(bytecode) {
  const hex = String(bytecode || '').replace(/^0x/, '').toLowerCase();
  const selectors = new Set();
  for (let pc = 0; pc < hex.length / 2;) {
    const opcode = Number.parseInt(hex.slice(pc * 2, pc * 2 + 2), 16);
    if (opcode === 0x63 && pc * 2 + 10 <= hex.length) selectors.add(hex.slice(pc * 2 + 2, pc * 2 + 10));
    pc += opcode >= 0x60 && opcode <= 0x7f ? 1 + opcode - 0x5f : 1;
  }
  return selectors;
}
function findSelector(bytecode, candidates) { const pushed = extractPushedSelectors(bytecode); return candidates.find(selector => pushed.has(selector)); }

async function resolveProxy(provider, address, depth = 0, seen = new Set()) {
  const normalized = getAddress(address);
  if (depth >= 5 || seen.has(normalized)) return { address: normalized, kind: 'max_depth_or_cycle', depth };
  seen.add(normalized);
  let implementationSlot;
  let legacyImplementationSlot;
  let beaconSlot;
  try {
    implementationSlot = await provider.getStorage(normalized, EIP1967_IMPLEMENTATION_SLOT);
    legacyImplementationSlot = await provider.getStorage(normalized, LEGACY_ZEPPELIN_IMPLEMENTATION_SLOT);
    beaconSlot = await provider.getStorage(normalized, EIP1967_BEACON_SLOT);
  } catch (error) {
    return { address: normalized, kind: 'resolution_failed', depth, error: error?.code || error?.message || 'storage_read_failed' };
  }
  const implementation = addressFromStorage(implementationSlot);
  if (implementation && implementation !== normalized) {
    const next = await resolveProxy(provider, implementation, depth + 1, seen);
    return { proxy: normalized, implementation, address: next.address, kind: 'eip1967', depth, next };
  }
  const legacyImplementation = addressFromStorage(legacyImplementationSlot);
  if (legacyImplementation && legacyImplementation !== normalized) {
    const next = await resolveProxy(provider, legacyImplementation, depth + 1, seen);
    return { proxy: normalized, implementation: legacyImplementation, address: next.address, kind: 'legacy', depth, next };
  }
  const beacon = addressFromStorage(beaconSlot);
  if (beacon) {
    try {
      const returned = await provider.call({ to: beacon, data: IMPLEMENTATION_SELECTOR });
      const beaconImplementation = addressFromStorage(returned);
      if (!beaconImplementation) return { proxy: normalized, beacon, address: normalized, kind: 'unresolved_beacon', depth };
      const next = await resolveProxy(provider, beaconImplementation, depth + 1, seen);
      return { proxy: normalized, beacon, implementation: beaconImplementation, address: next.address, kind: 'beacon', depth, next };
    } catch (error) { return { proxy: normalized, beacon, address: normalized, kind: 'resolution_failed', depth, error: error?.code || error?.message || 'beacon_read_failed' }; }
  }
  // Older proxies often expose implementation() without using the EIP-1967 slot.
  try {
    const returned = await provider.call({ to: normalized, data: IMPLEMENTATION_SELECTOR });
    const legacyImplementation = addressFromStorage(returned);
    if (legacyImplementation && legacyImplementation !== normalized) {
      const next = await resolveProxy(provider, legacyImplementation, depth + 1, seen);
      return { proxy: normalized, implementation: legacyImplementation, address: next.address, kind: 'legacy', depth, next };
    }
  } catch { /* A normal contract may not implement implementation(); continue as direct. */ }
  return { address: normalized, kind: 'direct', depth };
}

async function getJson(url, options = {}) {
  const attempts = options.retries ?? 1;
  let last = null;
  for (let attempt = 0; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchImpl(url, { ...options, retries: undefined, signal: AbortSignal.timeout(Math.min(options.timeoutMs || 2500, 2500)) });
      const text = await response.text();
      let body = null; try { body = text ? JSON.parse(text) : null; } catch { body = null; }
      if (!response.ok) return { ok: false, status: response.status, body };
      return { ok: true, status: response.status, body };
    } catch (error) { last = error; }
  }
  return { ok: false, status: 0, error: last?.name || 'request_failed', body: null };
}

async function getVerifiedSource(chainId, address, chain) {
  const attempts = [];
  const record = (provider, result, status) => attempts.push({ provider, status, httpStatus: result?.status || undefined });
  if (process.env.ETHERSCAN_API_KEY) {
    const query = new URLSearchParams({ chainid: chainId, module: 'contract', action: 'getsourcecode', address, apikey: process.env.ETHERSCAN_API_KEY });
    const result = await getJson(`https://api.etherscan.io/v2/api?${query}`);
    const item = result.body?.result?.[0];
    if (result.ok && result.body?.status === '1' && item?.SourceCode) { record('Etherscan V2', result, 'verified'); return { source: item, provider: 'Etherscan V2', match: 'verified', attempts }; }
    record('Etherscan V2', result, result.status === 0 ? 'unreachable' : 'not_verified');
  } else attempts.push({ provider: 'Etherscan V2', status: 'not_configured' });
  if (process.env.BLOCKSCOUT_API_KEY) {
    const query = new URLSearchParams({ chain_id: chainId, module: 'contract', action: 'getsourcecode', address, apikey: process.env.BLOCKSCOUT_API_KEY });
    const result = await getJson(`https://api.blockscout.com/v2/api?${query}`);
    const item = result.body?.result?.[0];
    if (result.ok && result.body?.status === '1' && item?.SourceCode) { record('Blockscout API', result, 'verified'); return { source: item, provider: 'Blockscout API', match: 'verified', attempts }; }
    record('Blockscout API', result, result.status === 0 ? 'unreachable' : 'not_verified');
  } else attempts.push({ provider: 'Blockscout API', status: 'not_configured' });
  if (chain.blockscout) {
    const result = await getJson(`${chain.blockscout}/api/v2/smart-contracts/${address}`);
    const body = result.body;
    if (result.ok && body && body.is_verified === true && (body.source_code || body.abi)) { record('Blockscout instance', result, 'verified'); return { source: body, provider: 'Blockscout instance', match: 'verified', attempts }; }
    record('Blockscout instance', result, result.status === 0 ? 'unreachable' : 'not_verified');
  }
  const sourcify = await getJson(`https://sourcify.dev/server/v2/contract/${chainId}/${address}`);
  if (sourcify.ok && sourcify.body && (sourcify.body.match === 'match' || sourcify.body.runtimeMatch === 'match' || sourcify.body.isVerified === true || sourcify.body.status === 'perfect' || sourcify.body.status === 'partial')) { record('Sourcify V2', sourcify, 'verified'); return { source: sourcify.body, provider: 'Sourcify V2', match: sourcify.body.match || sourcify.body.runtimeMatch || sourcify.body.status || 'verified', attempts }; }
  record('Sourcify V2', sourcify, sourcify.status === 0 ? 'unreachable' : 'not_verified');
  return { source: null, attempts };
}

function scanEvmBytecode({ chainId, chain, checksummed, code, blockNumber, sourceResult, proxy }) {
  if (!sourceResult?.source) {
    const findings = [finding('source-verification', 'Verified source', 'unknown', 'definitive', 'Source verification is unavailable, so source-level conclusions are withheld.')];
    if (proxy.kind !== 'direct') findings.push(finding('upgradeable', 'Upgradeable proxy', 'flagged', 'definitive', 'Proxy implementation was resolved; proxy upgrade/admin controls require review.', { proxy: true }));
    return { ok: true, chain: chain.name, chainId, address: checksummed, blockNumber, proxy, verification: { verified: false, status: 'not_verified', message: 'No verified source was confirmed by the configured providers; this result is not a pass.', providerAttempts: sourceResult?.attempts || [] }, findings, securityStatus: 'unknown', isMalicious: false, summary: { riskLevel: 'unknown', pass: false, passReason: 'verification_unavailable', reason: 'Unverified contracts never receive a pass.' } };
  }
  const matches = Object.fromEntries(Object.entries(SELECTORS).map(([key, selectors]) => [key, findSelector(code, selectors)]));
  const proxyResolved = proxy.kind !== 'direct';
  const findings = [
    finding('owner-power', 'Owner powers', matches.owner ? 'flagged' : 'not_detected', 'heuristic', matches.owner ? 'Bytecode contains a known owner/admin getter selector; inspect access control.' : 'No common owner/admin getter selector was detected.', { selector: matches.owner }),
    finding('owner-mint', 'Owner mint', matches.mint ? 'flagged' : 'not_detected', 'heuristic', matches.mint ? 'Bytecode contains a known mint-related selector; confirm caller restrictions.' : 'No known mint selector was detected.', { selector: matches.mint }),
    finding('blacklist', 'Blacklist/blocklist', matches.blacklist ? 'flagged' : 'not_detected', 'heuristic', matches.blacklist ? 'Bytecode contains a known blacklist selector.' : 'No known blacklist selector was detected.', { selector: matches.blacklist }),
    finding('pausable', 'Pausable', matches.pause ? 'flagged' : 'not_detected', 'heuristic', matches.pause ? 'Bytecode contains pause/unpause selectors.' : 'No common pause/unpause selector was detected.', { selector: matches.pause }),
    finding('upgradeable', 'Upgradeable proxy', proxyResolved || matches.upgrade ? 'flagged' : 'not_detected', 'definitive', proxyResolved ? 'Proxy implementation was resolved; proxy upgrade/admin controls require review.' : matches.upgrade ? 'Bytecode contains a known upgrade selector.' : 'No proxy or known upgrade selector was detected.', { selector: matches.upgrade, proxy: proxyResolved }),
    finding('owner-fee', 'Owner-changeable fees', matches.fee ? 'flagged' : 'not_detected', 'heuristic', matches.fee ? 'Bytecode contains a known fee setter selector; inspect bounds and authorization.' : 'No known fee setter selector was detected.', { selector: matches.fee }),
    finding('ownership', 'Ownership renounced', matches.owner ? 'unknown' : 'not_detected', 'heuristic', matches.owner ? 'Ownership cannot be classified from selector presence alone.' : 'No owner getter was detected; renouncement cannot be proven.')
  ];
  const flagged = findings.filter(item => item.status === 'flagged').length;
  return { ok: true, chain: chain.name, chainId, address: checksummed, blockNumber, proxy, verification: { verified: true, status: 'verified', provider: sourceResult.provider, match: sourceResult.match }, findings, securityStatus: flagged ? 'review_required' : 'no_known_flags', isMalicious: false, summary: { riskLevel: flagged ? 'elevated' : 'no_known_flags', pass: !flagged, passReason: flagged ? 'heuristic_flags_detected' : 'no_known_flags', reason: flagged ? `${flagged} finding(s) require review.` : 'No known flags were detected; this is not a safety guarantee.' } };
}

function validSolanaAddress(address) { return typeof address === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address); }
function parseToken2022Extensions(rawData) {
  const extensions = [];
  for (let offset = 82; offset + 4 <= rawData.length;) {
    const type = rawData.readUInt16LE(offset); const length = rawData.readUInt16LE(offset + 2);
    if (!type || offset + 4 + length > rawData.length) break;
    extensions.push({ type, length }); offset += 4 + length;
  }
  return extensions;
}
async function scanSolana(address) {
  if (!validSolanaAddress(address)) return { ok: false, error: { code: 'INVALID_ADDRESS', message: 'Solana address must be a valid base58 public key.' } };
  const rpc = SOLANA.rpc();
  const post = (payload) => fetchImpl(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(2500) }).then(response => response.json());
  const [accountResponse, slotResponse] = await Promise.all([post({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'base64', commitment: 'confirmed' }] }), post({ jsonrpc: '2.0', id: 2, method: 'getSlot', params: [{ commitment: 'confirmed' }] })]);
  if (accountResponse.error) return { ok: false, error: { code: 'RPC_ERROR', message: accountResponse.error.message || 'Solana RPC returned an error.' } };
  const account = accountResponse.result?.value;
  if (!account) return { ok: false, error: { code: 'ACCOUNT_NOT_FOUND', message: 'No Solana account exists at this address.' }, chain: SOLANA.name, chainId: SOLANA.id, address, slot: slotResponse.result };
  const executable = Boolean(account.executable);
  const rawData = account.data?.[0] ? Buffer.from(account.data[0], 'base64') : Buffer.alloc(0);
  const isTokenProgram = account.owner === TOKEN_PROGRAM || account.owner === TOKEN_2022_PROGRAM;
  const looksLikeTokenAccount = isTokenProgram && rawData.length >= 165 && rawData[108] >= 1 && rawData[108] <= 2;
  const isSplMint = isTokenProgram && !looksLikeTokenAccount && rawData.length >= 82;
  const isToken2022 = isSplMint && account.owner === TOKEN_2022_PROGRAM;
  const extensions = isToken2022 ? parseToken2022Extensions(rawData) : [];
  const permanentDelegate = extensions.some(extension => extension.type === TOKEN_2022_PERMANENT_DELEGATE);
  const mintAuthorityPresent = isSplMint && rawData.readUInt32LE(0) !== 0;
  const freezeAuthorityPresent = isSplMint && rawData.readUInt32LE(46) !== 0;
  const authorityRisk = mintAuthorityPresent || freezeAuthorityPresent || permanentDelegate;
  const findings = [finding('solana-executable', 'Executable program', executable ? 'program_account' : 'data_account', 'definitive', executable ? 'The account is marked executable by Solana.' : 'The account is not marked executable.', { executable })];
  if (looksLikeTokenAccount) findings.push(finding('solana-token-account', 'Token account', 'token_account', 'definitive', 'The account has token-account layout; mint authority fields are not interpreted as mint fields.', { accountType: 'token_account' }));
  if (isSplMint) {
    findings.push(finding('solana-mint-authority', 'Mint authority', mintAuthorityPresent ? 'present' : 'renounced_or_absent', 'definitive', mintAuthorityPresent ? 'The mint retains authority to create more tokens.' : 'The mint does not report an active mint authority.', { present: mintAuthorityPresent }));
    findings.push(finding('solana-freeze-authority', 'Freeze authority', freezeAuthorityPresent ? 'present' : 'renounced_or_absent', 'definitive', freezeAuthorityPresent ? 'The mint retains authority to freeze token accounts.' : 'The mint does not report an active freeze authority.', { present: freezeAuthorityPresent }));
    if (isToken2022) findings.push(finding('token-2022-permanent-delegate', 'Permanent delegate', permanentDelegate ? 'present' : 'not_detected', 'definitive', permanentDelegate ? 'Permanent Delegate can transfer or burn tokens from any holder; review as high risk.' : 'No Permanent Delegate extension was detected.', { present: permanentDelegate }));
  }
  if (executable) findings.push(finding('solana-verification', 'Verified build', 'unknown', 'definitive', 'Executable programs require verified-build/source evidence.'));
  const token = isSplMint ? { standard: isToken2022 ? 'Token-2022' : 'SPL Token', supply: rawData.readBigUInt64LE(36).toString(), decimals: rawData[44], extensions: extensions.map(extension => extension.type) } : undefined;
  return { ok: true, chain: SOLANA.name, chainId: SOLANA.id, address, slot: slotResponse.result, account: { owner: account.owner, executable, accountType: executable ? 'program' : looksLikeTokenAccount ? 'token_account' : isSplMint ? 'mint' : 'data', lamports: account.lamports, dataEncoding: 'base64' }, verification: isSplMint ? { verified: null, status: 'not_applicable', message: 'Verified builds apply to executable programs, not token mint accounts.' } : { verified: false, status: 'not_verified', message: 'Executable Solana programs require verified-build/source evidence.' }, findings, token, securityStatus: isSplMint ? (authorityRisk ? 'review_required' : 'no_known_authority_flags') : 'unknown', isMalicious: false, summary: { riskLevel: isSplMint ? (authorityRisk ? 'high' : 'no_known_flags') : 'unknown', pass: isSplMint ? !authorityRisk : false, passReason: isSplMint ? (authorityRisk ? 'token_authority_or_extension' : 'no_known_flags') : 'verification_unavailable', reason: isSplMint ? (authorityRisk ? 'Token authority or high-risk extension requires review.' : 'No active mint/freeze authority or Permanent Delegate was detected; this is not a safety guarantee.') : 'Executable programs require verified-build/source evidence.' } };
}

async function scanContractInternal({ chainId, address }) {
  const normalizedChain = typeof chainId === 'string' ? chainId : '';
  if (normalizedChain === SOLANA.id || normalizedChain === 'solana') return scanSolana(address);
  const chain = EVM_CHAINS[normalizedChain];
  if (!chain) return { ok: false, error: { code: 'UNSUPPORTED_CHAIN', message: `Supported chains: ${SUPPORTED_CHAINS.join(', ')}.` } };
  let checksummed; try { checksummed = getAddress(address); } catch { return { ok: false, error: { code: 'INVALID_ADDRESS', message: 'contractAddress must be a valid EVM address.' } }; }
  const provider = providerFactory(chain.rpc(), normalizedChain);
  let proxy; let blockNumber;
  try { proxy = await resolveProxy(provider, checksummed); blockNumber = await provider.getBlockNumber(); } catch (error) { return { ok: false, chain: chain.name, chainId: normalizedChain, address: checksummed, error: { code: error?.code === 'SCAN_TIMEOUT' ? 'SCAN_TIMEOUT' : 'RPC_ERROR', message: error?.code === 'SCAN_TIMEOUT' ? 'Scan exceeded the maximum time limit.' : 'RPC endpoint failed while resolving the contract.', detail: error?.code || error?.message || 'rpc_request_failed' } }; }
  if (proxy.kind === 'resolution_failed' || proxy.kind === 'unresolved_beacon' || proxy.kind === 'max_depth_or_cycle') return { ok: true, chain: chain.name, chainId: normalizedChain, address: checksummed, blockNumber, proxy, securityStatus: 'unknown', isMalicious: false, verification: { verified: false, status: 'unknown', providerAttempts: [], message: 'Proxy resolution failed or was incomplete; no approval is issued.' }, findings: [finding('proxy-resolution', 'Proxy implementation', 'unknown', 'definitive', 'A required storage or implementation read failed, so the contract is not treated as direct.', { proxy })], summary: { riskLevel: 'unknown', pass: false, passReason: 'proxy_unresolved', reason: 'Proxy resolution is required before analysis.' } };
  const analysisAddress = proxy.address;
  let code; let source;
  try { [code, source] = await Promise.all([provider.getCode(analysisAddress), getVerifiedSource(normalizedChain, analysisAddress, chain)]); } catch (error) { return { ok: false, chain: chain.name, chainId: normalizedChain, address: checksummed, blockNumber, proxy, error: { code: error?.code === 'SCAN_TIMEOUT' ? 'SCAN_TIMEOUT' : 'RPC_ERROR', message: error?.code === 'SCAN_TIMEOUT' ? 'Scan exceeded the maximum time limit.' : 'RPC endpoint failed while reading contract bytecode.', detail: error?.code || error?.message || 'rpc_request_failed' } }; }
  if (code === '0x') return { ok: false, error: { code: 'NO_CONTRACT', message: 'No deployed contract bytecode exists at this address.' }, chain: chain.name, chainId: normalizedChain, address: checksummed, blockNumber };
  return scanEvmBytecode({ chainId: normalizedChain, chain, checksummed, code, blockNumber, proxy, sourceResult: source });
}

export function supportedChains() { return SUPPORTED_CHAINS.map(id => id === SOLANA.id ? { chainId: id, name: SOLANA.name, family: 'solana' } : { chainId: id, name: EVM_CHAINS[id].name, family: 'evm' }); }
export function scanContract(args) { return boundedScan(async () => { const result = await scanContractInternal(args); if (result.summary) result.summary.decision = result.summary.pass ? 'no_known_flags_found' : result.summary.passReason === 'verification_unavailable' || result.summary.passReason === 'proxy_unresolved' ? 'unknown' : 'review_required'; return result; }); }
export function __setTestAdapters({ provider, fetch } = {}) { if (provider) providerFactory = provider; if (fetch) fetchImpl = fetch; }
export function __resetTestAdapters() { providerFactory = (rpc, chainId) => new JsonRpcProvider(rpc, Number(chainId), { staticNetwork: true }); fetchImpl = globalThis.fetch; }
