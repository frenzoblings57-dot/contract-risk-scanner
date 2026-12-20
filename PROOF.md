# S2-HI-04 proof status

Date: 2026-12-20
Service: `contract-risk-scanner`

## Completed

- Approved scope implemented: `POST /v1/scan`, chain IDs 1/8453/42161.
- JSON errors and JSON success responses implemented.
- Unverified contracts explicitly return `verification.status=not_verified` and `summary.pass=false`.
- Findings label `certainty` as `definitive` or `heuristic`; selector-based findings are heuristic.
- `GET /health` and `GET /v1/health` implemented for RelayMiner probing.
- `npm run check`: passed.
- `npm test`: 3 passed, 0 failed.
- Live HTTP health request: passed.
- Live scan request against Base address `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`: service returned JSON and correctly refused to pass because Sourcify full-match verification was unavailable.
- Multi-chain release `1.1.0` adds Ethereum, BNB Smart Chain, Base, Arbitrum, Polygon, OP Mainnet, Avalanche C-Chain, Linea, Scroll, zkSync Era, Robinhood Chain, and Solana mainnet.
- Live BSC WBNB request completed through BSC RPC and returned the conservative unverified result.
- Live Solana USDC mint request completed through Solana RPC, identified the SPL Token mint, supply and decimals, and flagged active mint and freeze authorities.
- Release `1.2.0` adds provider diagnostics, Etherscan V2 and unified Blockscout API support, bounded retries/timeouts, and explicit `securityStatus`, `isMalicious`, and `summary.passReason` fields.
- A live Ethereum WETH scan through the upgraded pipeline returned `securityStatus: no_known_flags`, `isMalicious: false`, and `pass: true`; this remains a heuristic result, not an audit.
- Mandatory EIP-1967 implementation and beacon proxy resolution is now performed before EVM analysis, recursively bounded to three levels. An unresolved proxy is never approved.

## Not yet completed

This sandbox has no Pocket wallet/keyring, funded MainNet owner/operator, staked Supplier, persistent TLS host, Redis/RelayMiner, or Pocket Application credentials. Therefore no honest claim can be made yet for:

- MainNet service registration transaction or service ID Explorer reference.
- Supplier staking/activation.
- Pocket relay through a live RelayMiner.
- On-chain claim/proof transaction.

Those steps require the operator's own funded credentials and a persistent host. The exact command/configuration sequence is documented in `README.md` and `relayminer-service.example.yaml`.
