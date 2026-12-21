import { JsonRpcProvider, getAddress, id as selectorHash } from 'ethers';

function rpcUrls(envName, defaults) {
  const configured = process.env[envName];
  const fallbackEnv = process.env[`${envName}_FALLBACKS`];
  const parse = (value) => (value || '').split(',').map(url => url.trim()).filter(Boolean);
  const primary = configured ? parse(configured) : defaults;
  return [...new Set([...primary, ...parse(fallbackEnv)])];
}

const EVM_CHAINS = {
  '1': { name: 'Ethereum', rpc: () => rpcUrls('RPC_ETHEREUM', ['https://eth.api.pocket.network']), blockscout: 'https://eth.blockscout.com' },
  '56': { name: 'BNB Smart Chain', rpc: () => rpcUrls('RPC_BSC', ['https://bsc.api.pocket.network']), blockscout: null },
  '8453': { name: 'Base', rpc: () => rpcUrls('RPC_BASE', ['https://base.api.pocket.network']), blockscout: 'https://base.blockscout.com' },
  '42161': { name: 'Arbitrum One', rpc: () => rpcUrls('RPC_ARBITRUM', ['https://arb-one.api.pocket.network']), blockscout: 'https://arbitrum.blockscout.com' },
  '137': { name: 'Polygon', rpc: () => rpcUrls('RPC_POLYGON', ['https://poly.api.pocket.network']), blockscout: 'https://polygon.blockscout.com' },
  '10': { name: 'OP Mainnet', rpc: () => rpcUrls('RPC_OPTIMISM', ['https://op.api.pocket.network']), blockscout: 'https://optimism.blockscout.com' },
  '43114': { name: 'Avalanche C-Chain', rpc: () => rpcUrls('RPC_AVALANCHE', ['https://avax.api.pocket.network']), blockscout: null },
  '59144': { name: 'Linea', rpc: () => rpcUrls('RPC_LINEA', ['https://linea.api.pocket.network']), blockscout: 'https://linea.blockscout.com' },
  '534352': { name: 'Scroll', rpc: () => rpcUrls('RPC_SCROLL', ['https://scroll.api.pocket.network']), blockscout: 'https://scroll.blockscout.com' },
  '324': { name: 'zkSync Era', rpc: () => rpcUrls('RPC_ZKSYNC', ['https://zksync-era.api.pocket.network']), blockscout: 'https://zksync.blockscout.com' },
  '4663': { name: 'Robinhood Chain', rpc: () => rpcUrls('RPC_ROBINHOOD', ['https://rpc.mainnet.chain.robinhood.com']), blockscout: 'https://robinhoodchain.blockscout.com' }
};
const SOLANA = { id: 'solana-mainnet', name: 'Solana', rpc: () => rpcUrls('RPC_SOLANA', ['https://solana.api.pocket.network']) };
const SUPPORTED_CHAINS = [...Object.keys(EVM_CHAINS), SOLANA.id];
const EIP1967_IMPLEMENTATION_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const EIP1967_BEACON_SLOT = '0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50';
const LEGACY_ZEPPELIN_IMPLEMENTATION_SLOT = '0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3';
const IMPLEMENTATION_SELECTOR = '0x5c60da1b';
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
const TOKEN_2022_PERMANENT_DELEGATE = 12;
const MAX_SCAN_MS = 20000;
const MAX_RPC_ATTEMPT_MS = 8000;
const MAX_CONCURRENT_SCANS = 4;
const SCAN_CACHE_TTL_MS = 45_000;
const MAX_SCAN_CACHE_ENTRIES = 500;
let activeScans = 0;
const waiters = [];
let providerFactory = (rpc, chainId) => new JsonRpcProvider(rpc, Number(chainId), { staticNetwork: true });
let fetchImpl = globalThis.fetch;
let now = () => Date.now();
const scanCache = new Map();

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
function withTimeout(promise, ms = MAX_SCAN_MS, code = 'SCAN_TIMEOUT') {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error(code.toLowerCase()), { code })), ms); })]).finally(() => clearTimeout(timer));
}
function cacheKey(chainId, address) {
  const chain = chainId === 'solana' ? SOLANA.id : String(chainId ?? '');
  const target = chain === SOLANA.id ? String(address ?? '') : String(address ?? '').toLowerCase();
  return `${chain}:${target}`;
}
function cachedResult(key) {
  const entry = scanCache.get(key);
  if (!entry) return null;
  if (now() - entry.savedAt >= SCAN_CACHE_TTL_MS) { scanCache.delete(key); return null; }
  return entry.result;
}
function storeCachedResult(key, result) {
  if (result?.ok !== true || ['RPC_ERROR', 'SCAN_TIMEOUT'].includes(result.error?.code)) return;
  if (scanCache.size >= MAX_SCAN_CACHE_ENTRIES) scanCache.delete(scanCache.keys().next().value);
  scanCache.set(key, { savedAt: now(), result });
}
async function acquireScanSlot() { if (activeScans < MAX_CONCURRENT_SCANS) { activeScans += 1; return; } await new Promise(resolve => waiters.push(resolve)); activeScans += 1; }
function releaseScanSlot() { activeScans -= 1; const next = waiters.shift(); if (next) next(); }
async function boundedScan(fn) {
  await acquireScanSlot();
  let timedOut = false;
  try { return await withTimeout(fn(() => timedOut)); }
  catch (error) { if (error?.code === 'SCAN_TIMEOUT') timedOut = true; return { ok: false, error: { code: error?.code === 'SCAN_TIMEOUT' ? 'SCAN_TIMEOUT' : 'INTERNAL_ERROR', message: error?.code === 'SCAN_TIMEOUT' ? 'Scan exceeded the maximum time limit.' : 'The scan could not be completed.' } }; }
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
  if (sourcify.ok && sourcify.body && ((['match', 'exact_match'].includes(sourcify.body.match) || ['match', 'exact_match'].includes(sourcify.body.runtimeMatch)) || sourcify.body.isVerified === true || sourcify.body.status === 'perfect' || sourcify.body.status === 'partial')) { record('Sourcify V2', sourcify, 'verified'); return { source: sourcify.body, provider: 'Sourcify V2', match: sourcify.body.match || sourcify.body.runtimeMatch || sourcify.body.status || 'verified', attempts }; }
  record('Sourcify V2', sourcify, sourcify.status === 0 ? 'unreachable' : 'not_verified');
  return { source: null, attempts };
}

function ownershipFinding(status) {
  if (status?.kind === 'active') return finding('ownership', 'Ownership status', 'flagged', 'definitive', 'owner() returned a nonzero address; active ownership requires review.', { status: 'active', owner: status.owner });
  if (status?.kind === 'renounced') return finding('ownership', 'Ownership status', 'not_detected', 'definitive', 'owner() returned the zero address; ownership is renounced.', { status: 'renounced', owner: status.owner });
  if (status?.kind === 'unknown') return finding('ownership', 'Ownership status', 'unknown', 'definitive', 'The owner() getter was present but its current value could not be read reliably.');
  return finding('ownership', 'Ownership status', 'not_detected', 'heuristic', 'No owner() getter selector was detected; ownership status cannot be inferred.');
}

function scanEvmBytecode({ chainId, chain, checksummed, code, blockNumber, sourceResult, proxy, ownership }) {
  const matches = Object.fromEntries(Object.entries(SELECTORS).map(([key, selectors]) => [key, findSelector(code, selectors)]));
  const ownershipSignal = ownershipFinding(ownership);
  const proxyResolved = proxy.kind !== 'direct';
  const sourceVerified = Boolean(sourceResult?.source);
  const findings = [
    finding('source-verification', 'Verified source', sourceVerified ? 'verified' : 'unknown', 'definitive', sourceVerified ? 'A source provider reports a verified match; this is not an audit.' : 'Verified source was not confirmed; conclusions based on source code are unavailable.'),
    finding('owner-power', 'Possible owner/admin surface', matches.owner ? 'flagged' : 'not_detected', 'heuristic', matches.owner ? 'A known owner/admin selector is present in bytecode; selector presence does not prove the function is enabled or who can call it.' : 'No common owner/admin selector was detected; custom access controls may still exist.', { selector: matches.owner }),
    finding('owner-mint', 'Possible mint surface', matches.mint ? 'flagged' : 'not_detected', 'heuristic', matches.mint ? 'A known mint-related selector is present in bytecode; selector presence does not prove unrestricted minting or caller permissions.' : 'No known mint selector was detected; custom mint logic may still exist.', { selector: matches.mint }),
    finding('blacklist', 'Possible blacklist/blocklist surface', matches.blacklist ? 'flagged' : 'not_detected', 'heuristic', matches.blacklist ? 'A known blacklist selector is present in bytecode; this does not establish that a tested trader is blocked.' : 'No known blacklist selector was detected; custom restrictions may still exist.', { selector: matches.blacklist }),
    finding('pausable', 'Possible pause surface', matches.pause ? 'flagged' : 'not_detected', 'heuristic', matches.pause ? 'Known pause/unpause selectors are present; this does not establish current pause state or caller permissions.' : 'No common pause selector was detected; custom pause logic may still exist.', { selector: matches.pause }),
    finding('upgradeable', 'Upgradeable proxy or selector', proxyResolved || matches.upgrade ? 'flagged' : 'not_detected', proxyResolved ? 'definitive' : 'heuristic', proxyResolved ? 'A proxy implementation was resolved; implementation and admin controls require review.' : matches.upgrade ? 'A known upgrade selector is present; selector presence alone does not prove upgradeability.' : 'No recognized proxy or upgrade selector was detected.', { selector: matches.upgrade, proxy: proxyResolved }),
    finding('owner-fee', 'Possible fee setter surface', matches.fee ? 'flagged' : 'not_detected', 'heuristic', matches.fee ? 'A known fee-setter selector is present; actual fee limits and caller permissions were not established by selector matching.' : 'No known fee setter was detected; custom fee logic may still exist.', { selector: matches.fee }),
    ownershipSignal
  ];
  const flagged = findings.filter(item => item.status === 'flagged').length;
  if (!sourceVerified) return { ok: true, chain: chain.name, chainId, address: checksummed, blockNumber, proxy, verification: { verified: false, status: 'not_verified', message: 'No verified source was confirmed; bytecode selector signals are heuristic only.', providerAttempts: sourceResult?.attempts || [] }, findings, securityStatus: 'unknown', isMalicious: false, summary: { riskLevel: 'unknown', pass: false, passReason: 'verification_unavailable', reason: flagged ? `${flagged} bytecode signal(s) were observed, but source verification is unavailable; this is inconclusive.` : 'Verified source is unavailable and no known selector was detected; this is inconclusive.' } };
  return { ok: true, chain: chain.name, chainId, address: checksummed, blockNumber, proxy, verification: { verified: true, status: 'verified', provider: sourceResult.provider, match: sourceResult.match }, findings, securityStatus: flagged ? 'review_required' : 'no_known_flags', isMalicious: false, summary: { riskLevel: flagged ? 'elevated' : 'no_known_flags', pass: !flagged, passReason: flagged ? 'heuristic_flags_detected' : 'no_known_flags', reason: flagged ? `${flagged} heuristic finding(s) require review; these are not maliciousness verdicts.` : 'No known flags were detected; this is not a safety guarantee.' } };
}

function validSolanaAddress(address) { return typeof address === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address); }
function parseToken2022Extensions(rawData) {
  const extensions = [];
  for (let offset = 166; offset + 4 <= rawData.length;) {
    const type = rawData.readUInt16LE(offset); const length = rawData.readUInt16LE(offset + 2);
    if (!type || offset + 4 + length > rawData.length) break;
    extensions.push({ type, length }); offset += 4 + length;
  }
  return extensions;
}
async function scanSolana(address) {
  if (!validSolanaAddress(address)) return { ok: false, error: { code: 'INVALID_ADDRESS', message: 'Solana address must be a valid base58 public key.' } };
  let accountResponse; let slotResponse; let lastRpcError;
  for (const rpc of SOLANA.rpc()) {
    try {
      const post = async (payload) => {
        const response = await fetchImpl(rpc, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(MAX_RPC_ATTEMPT_MS) });
        const body = await response.json();
        if (!response.ok || body.error) throw Object.assign(new Error(body.error?.message || `Solana RPC HTTP ${response.status}`), { code: 'RPC_ERROR' });
        return body;
      };
      [accountResponse, slotResponse] = await withTimeout(Promise.all([post({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo', params: [address, { encoding: 'base64', commitment: 'confirmed' }] }), post({ jsonrpc: '2.0', id: 2, method: 'getSlot', params: [{ commitment: 'confirmed' }] })]), MAX_RPC_ATTEMPT_MS, 'RPC_TIMEOUT');
      break;
    } catch (error) { lastRpcError = error; accountResponse = null; slotResponse = null; }
  }
  if (!accountResponse) return { ok: false, error: { code: 'RPC_ERROR', message: 'All configured Solana RPC endpoints failed.', detail: lastRpcError?.code || lastRpcError?.message || 'rpc_request_failed' } };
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

async function getOwnershipStatus(provider, target, hasOwnerGetter) {
  if (!hasOwnerGetter) return null;
  const returned = await provider.call({ to: target, data: '0x8da5cb5b' });
  if (typeof returned !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(returned)) return { kind: 'unknown' };
  const owner = getAddress(`0x${returned.slice(-40).toLowerCase()}`);
  return /^0x0{40}$/i.test(owner) ? { kind: 'renounced', owner } : { kind: 'active', owner };
}

async function scanContractInternal({ chainId, address }) {
  const normalizedChain = typeof chainId === 'string' ? chainId : '';
  if (normalizedChain === SOLANA.id || normalizedChain === 'solana') return scanSolana(address);
  const chain = Object.hasOwn(EVM_CHAINS, normalizedChain) ? EVM_CHAINS[normalizedChain] : null;
  if (!chain) return { ok: false, error: { code: 'UNSUPPORTED_CHAIN', message: `Supported chains: ${SUPPORTED_CHAINS.join(', ')}.` } };
  let checksummed; try { checksummed = getAddress(address); } catch { return { ok: false, error: { code: 'INVALID_ADDRESS', message: 'contractAddress must be a valid EVM address.' } }; }

  let lastRpcError;
  for (const rpc of chain.rpc()) {
    try {
      const provider = providerFactory(rpc, normalizedChain);
      const data = await withTimeout((async () => {
        const proxy = await resolveProxy(provider, checksummed);
        if (proxy.kind === 'resolution_failed') throw Object.assign(new Error('proxy storage request failed'), { code: 'RPC_ERROR' });
        const blockNumber = await provider.getBlockNumber();
        if (proxy.kind === 'unresolved_beacon' || proxy.kind === 'max_depth_or_cycle') return { proxy, blockNumber };
        const code = await provider.getCode(proxy.address);
        if (code === '0x') return { proxy, blockNumber, code };
        const hasOwnerGetter = extractPushedSelectors(code).has('8da5cb5b');
        const ownership = await getOwnershipStatus(provider, checksummed, hasOwnerGetter);
        return { proxy, blockNumber, code, ownership };
      })(), MAX_RPC_ATTEMPT_MS, 'RPC_TIMEOUT');

      if (data.proxy.kind === 'unresolved_beacon' || data.proxy.kind === 'max_depth_or_cycle') return { ok: true, chain: chain.name, chainId: normalizedChain, address: checksummed, blockNumber: data.blockNumber, proxy: data.proxy, securityStatus: 'unknown', isMalicious: false, verification: { verified: false, status: 'unknown', providerAttempts: [], message: 'Proxy resolution was incomplete; no approval is issued.' }, findings: [finding('proxy-resolution', 'Proxy implementation', 'unknown', 'definitive', 'Proxy resolution is incomplete, so the target is not treated as a direct contract.', { proxy: data.proxy })], summary: { riskLevel: 'unknown', pass: false, passReason: 'proxy_unresolved', reason: 'Proxy resolution is required before analysis.' } };
      if (data.code === '0x') return { ok: false, error: { code: 'NO_CONTRACT', message: 'No deployed contract bytecode exists at this address.' }, chain: chain.name, chainId: normalizedChain, address: checksummed, blockNumber: data.blockNumber };
      const source = await getVerifiedSource(normalizedChain, data.proxy.address, chain);
      return scanEvmBytecode({ chainId: normalizedChain, chain, checksummed, code: data.code, blockNumber: data.blockNumber, proxy: data.proxy, sourceResult: source, ownership: data.ownership });
    } catch (error) { lastRpcError = error; }
  }
  const timedOut = lastRpcError?.code === 'SCAN_TIMEOUT';
  return { ok: false, chain: chain.name, chainId: normalizedChain, address: checksummed, error: { code: 'RPC_ERROR', message: 'All configured EVM RPC endpoints failed.', detail: lastRpcError?.code || lastRpcError?.message || (timedOut ? 'scan_timeout' : 'rpc_request_failed') } };
}

function explain({ summary, findings = [] }) {
  const flagged = findings.filter(item => item.status === 'flagged').map(item => item.label);
  const seen = flagged.length ? ` Signals seen: ${flagged.join(', ')}.` : '';
  if (summary.decision === 'no_known_flags_found') return { headline: 'No known warning signs found. This is not a safety guarantee.', nextStep: 'Review the source or an independent audit before a high-value transaction.' };
  if (summary.decision === 'unknown') return { headline: `Could not finish the check, so treat this as unapproved.${seen}`, nextStep: summary.passReason === 'proxy_unresolved' ? 'Resolve the proxy implementation, then rescan.' : 'Confirm the source on a block explorer, then rescan.' };
  return { headline: `Needs a manual review.${seen}`, nextStep: 'Check who controls these powers and what limits apply.' };
}

export function supportedChains() { return SUPPORTED_CHAINS.map(id => id === SOLANA.id ? { chainId: id, name: SOLANA.name, family: 'solana' } : { chainId: id, name: EVM_CHAINS[id].name, family: 'evm' }); }
export function rpcEndpointsForChain(chainId) { return EVM_CHAINS[String(chainId)]?.rpc() || []; }
export function scanContract(args) {
  const key = cacheKey(args?.chainId, args?.address ?? args?.contractAddress ?? args?.programAddress);
  const cached = cachedResult(key);
  if (cached && args?.fresh !== true) return Promise.resolve(cached);
  return boundedScan(async (hasTimedOut) => {
    const result = await scanContractInternal(args || {});
    if (result.summary) result.summary.decision = result.summary.pass ? 'no_known_flags_found' : result.summary.passReason === 'verification_unavailable' || result.summary.passReason === 'proxy_unresolved' ? 'unknown' : 'review_required';
    if (result.summary) Object.assign(result.summary, explain(result));
    if (!hasTimedOut()) storeCachedResult(key, result);
    return result;
  });
}
export function __setTestAdapters({ provider, fetch, clock } = {}) { if (provider) providerFactory = provider; if (fetch) fetchImpl = fetch; if (clock) now = clock; }
export function __clearScanCache() { scanCache.clear(); }
export function __resetTestAdapters() { providerFactory = (rpc, chainId) => new JsonRpcProvider(rpc, Number(chainId), { staticNetwork: true }); fetchImpl = globalThis.fetch; now = () => Date.now(); scanCache.clear(); }
