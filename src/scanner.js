import { JsonRpcProvider, getAddress } from 'ethers';

const CHAINS = {
  '1': { name: 'Ethereum', rpc: process.env.RPC_ETHEREUM || 'https://ethereum-rpc.publicnode.com' },
  '8453': { name: 'Base', rpc: process.env.RPC_BASE || 'https://base-rpc.publicnode.com' },
  '42161': { name: 'Arbitrum', rpc: process.env.RPC_ARBITRUM || 'https://arbitrum-one-rpc.publicnode.com' }
};

const SELECTORS = {
  owner: ['8da5cb5b', 'f2fde38b'],
  mint: ['40c10f19', 'a0712d68', '449a52f8', 'mint(address,uint256)'],
  blacklist: ['f9f92be4', '44337ea1', 'e47d6060', 'blocklist(address)', 'blacklist(address)'],
  pause: ['8456cb59', '3f4ba83a', 'pause()', 'unpause()'],
  upgrade: ['3659cfe6', '4f1ef286', '6f9dae70', 'upgradeTo(address)', 'upgradeToAndCall(address,bytes)'],
  fee: ['ce7c8a1f', 'e9e05c42', 'setFee(uint256)', 'setFees(uint256)']
};

function selectorHex(value) {
  if (/^[0-9a-f]{8}$/i.test(value)) return value.toLowerCase();
  return null;
}

function normaliseSignatureList(values) {
  return values.map(selectorHex).filter(Boolean);
}

const KNOWN = Object.fromEntries(Object.entries(SELECTORS).map(([k, v]) => [k, normaliseSignatureList(v)]));

function hasSelector(bytecode, selectors) {
  const code = bytecode.toLowerCase().replace(/^0x/, '');
  return selectors.find((s) => code.includes(s));
}

function finding(id, label, status, certainty, reason, evidence = {}) {
  return { id, label, status, certainty, reason, evidence };
}

async function getVerifiedSource(chainId, address) {
  const url = `https://repo.sourcify.dev/contracts/full_match/${chainId}/${address}/metadata.json`;
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const metadata = await response.json();
  return { provider: 'Sourcify', match: 'full', metadata };
}

export async function scanContract({ chainId, address }) {
  if (!CHAINS[chainId]) {
    return { ok: false, error: { code: 'UNSUPPORTED_CHAIN', message: 'Supported chain IDs are 1 (Ethereum), 8453 (Base), and 42161 (Arbitrum).' } };
  }
  let checksummed;
  try { checksummed = getAddress(address); } catch {
    return { ok: false, error: { code: 'INVALID_ADDRESS', message: 'contractAddress must be a valid EVM address.' } };
  }

  const chain = CHAINS[chainId];
  const provider = new JsonRpcProvider(chain.rpc, Number(chainId), { staticNetwork: true });
  const [code, blockNumber, source] = await Promise.all([
    provider.getCode(checksummed),
    provider.getBlockNumber(),
    getVerifiedSource(chainId, checksummed).catch(() => null)
  ]);

  if (code === '0x') {
    return { ok: false, error: { code: 'NO_CONTRACT', message: 'No deployed contract bytecode exists at this address.' }, chain: chain.name, chainId, address: checksummed, blockNumber };
  }

  if (!source) {
    return {
      ok: true, chain: chain.name, chainId, address: checksummed, blockNumber,
      verification: { verified: false, status: 'not_verified', message: 'Verified source was not found in Sourcify full-match records; this result is not a pass.' },
      findings: [finding('source-verification', 'Verified source', 'unknown', 'definitive', 'Source verification is unavailable, so source-level conclusions are withheld.')],
      summary: { riskLevel: 'unknown', pass: false, reason: 'Unverified contracts never receive a pass.' }
    };
  }

  const ownerSelector = hasSelector(code, KNOWN.owner);
  const mintSelector = hasSelector(code, KNOWN.mint);
  const blacklistSelector = hasSelector(code, KNOWN.blacklist);
  const pauseSelector = hasSelector(code, KNOWN.pause);
  const upgradeSelector = hasSelector(code, KNOWN.upgrade);
  const feeSelector = hasSelector(code, KNOWN.fee);

  const findings = [
    finding('owner-power', 'Owner powers', ownerSelector ? 'flagged' : 'not_detected', ownerSelector ? 'heuristic' : 'heuristic', ownerSelector ? 'Bytecode contains a known owner/admin getter selector; inspect source and access control before approving.' : 'No common owner/admin getter selector was detected in runtime bytecode.', { selector: ownerSelector }),
    finding('owner-mint', 'Owner mint', mintSelector ? 'flagged' : 'not_detected', 'heuristic', mintSelector ? 'Bytecode contains a known mint-related selector; confirm caller restrictions in verified source.' : 'No known mint selector was detected.', { selector: mintSelector }),
    finding('blacklist', 'Blacklist/blocklist', blacklistSelector ? 'flagged' : 'not_detected', 'heuristic', blacklistSelector ? 'Bytecode contains a known blacklist/blocklist selector.' : 'No known blacklist/blocklist selector was detected.', { selector: blacklistSelector }),
    finding('pausable', 'Pausable', pauseSelector ? 'flagged' : 'not_detected', 'heuristic', pauseSelector ? 'Bytecode contains pause/unpause selectors.' : 'No common pause/unpause selector was detected.', { selector: pauseSelector }),
    finding('upgradeable', 'Upgradeable proxy', upgradeSelector ? 'flagged' : 'not_detected', 'heuristic', upgradeSelector ? 'Bytecode contains a known upgrade selector; proxy implementation and admin must be reviewed.' : 'No common upgrade selector was detected in runtime bytecode.', { selector: upgradeSelector }),
    finding('owner-fee', 'Owner-changeable fees', feeSelector ? 'flagged' : 'not_detected', 'heuristic', feeSelector ? 'Bytecode contains a known fee setter selector; inspect bounds and authorization.' : 'No known fee setter selector was detected.', { selector: feeSelector }),
    finding('ownership', 'Ownership renounced', ownerSelector ? 'unknown' : 'not_detected', 'heuristic', ownerSelector ? 'Ownership cannot be classified from selector presence alone; inspect the verified source and current owner.' : 'No owner getter was detected; renouncement cannot be proven.')
  ];

  const flagged = findings.filter((x) => x.status === 'flagged').length;
  return {
    ok: true, chain: chain.name, chainId, address: checksummed, blockNumber,
    verification: { verified: true, status: 'verified', provider: source.provider, match: source.match },
    findings,
    summary: { riskLevel: flagged ? 'elevated' : 'no_known_flags', pass: !flagged, reason: flagged ? `${flagged} heuristic risk flag(s) require review.` : 'No known heuristic flags were detected; this is not a guarantee of safety.' }
  };
}
