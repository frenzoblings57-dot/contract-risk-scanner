# S2-HI-04 proof status

Release: `v1.4.1`
Service: `contract-risk-scanner`

## Fixed in v1.4.1

- Verified-source results are accepted only when a provider explicitly confirms source metadata. A missing-source object can never become `verified: true`.
- Sourcify uses the current Server V2 contract endpoint.
- BNB Smart Chain and Avalanche do not use web-page URLs as Blockscout APIs.
- Every resolved proxy is flagged as upgradeable, and implementation analysis is performed before heuristic checks.
- Storage or implementation-resolution failures return `unknown`; the scanner never silently treats the target as a direct contract.
- Proxy resolution supports EIP-1967, beacon, bounded recursive resolution, and legacy `implementation()` proxies.
- Token-2022 Permanent Delegate extensions are detected and treated as high risk.
- Solana token accounts are distinguished from mint accounts.
- Scans have an approximately eight-second time limit and a bounded concurrency queue.
- Function selectors are extracted from PUSH4 opcodes rather than matched against arbitrary bytecode text. Fee and blacklist selectors were corrected.
- Invalid JSON, null bodies, and missing chain IDs return HTTP 400 JSON errors.
- The service card and OpenAPI specification are pinned to release `v1.4.1`.

## Deterministic regression validation

`npm test`: **9 passed, 0 failed**.

The fake-RPC suite covers:

- missing source cannot produce a verified or passing result;
- explicitly verified source can produce findings;
- arbitrary bytecode text is not treated as a function selector;
- resolved proxies are flagged upgradeable;
- failed storage reads produce an unresolved/unknown result;
- Token-2022 Permanent Delegate detection;
- token-account versus mint-account classification;
- malformed and unsupported requests;
- scan timeout behavior.

`npm run check`: passed.

## Live validation

The earlier live matrix found working RPC/scanner behavior across Ethereum, BNB Smart Chain, Base, Arbitrum, Polygon, OP Mainnet, Avalanche, Linea, Scroll, zkSync Era, Robinhood Chain, and Solana. The v1.4.1 release must be rechecked against operator-supplied production RPCs before registration because public endpoints can rate-limit or change.

These backend checks do not prove Pocket registration, Supplier activation, RelayMiner routing, or an on-chain claim. Those require the operator's funded Pocket credentials and persistent host.
