# v1.5.1 proof status

Release: `v1.5.1`

Service: `contract-risk-scanner`

## Scope and implementation

This release provides evidence-first, read-only contract and token screening across supported EVM chains and Solana. The service does not perform trade simulation or broadcast transactions. Every response is a JSON object.
## Deterministic validation

The checks run after the implementation changes:

```text
npm run check
# passed: server.js, scanner.js, scanner.js syntax checks

npm test
# tests 23
# pass 23
# fail 0
# duration_ms 8862.751879
```

The suite covers unsupported-chain and malformed-request handling, source-verification fail-closed behavior, heuristic surfacing, proxy resolution, Solana account/token interpretation, request errors, cache reuse and expiry, failure non-caching, RPC fallback, owner status, the no-RPC health probe, scan timeout. Tests use deterministic adapters; they do not establish live RPC or Pocket deployment behavior.

An optional smoke test used public read-only RPCs to fork Ethereum mainnet at block `26,676,420` and simulated a USDC/WETH Uniswap V2 buy and sell locally. It returned `sell_succeeded` with `transactionBroadcast: false`; this validates only that one route at that block and is not a token-safety conclusion.

Docker image build validation was not available because the Docker CLI is not installed in this environment; the Dockerfile itself was reviewed but not built here.

No registration, staking, deployment, commit, tag, or push was performed. No signing keys were accessed. The previously completed LINK, UNI, WLFI, and RENDER scans were not repeated as part of this refactor. No transaction was broadcast to a public chain.
