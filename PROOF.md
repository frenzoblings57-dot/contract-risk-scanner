# v1.5.0 proof status

Release: `v1.5.0`

Service: `contract-risk-scanner`

## Scope and implementation

This release refocuses the service on evidence-first, read-only pre-trade screening. The contract scanner surfaces bytecode selector heuristics even when source verification is unavailable, and labels them as heuristics rather than proof. `POST /v1/pretrade` requests a fresh scan and, when a reliable Ethereum block is available, tests one narrowly scoped Uniswap V2 WETH-pair buy/approve/sell path on a disposable local Anvil fork fixed to that block.

The simulation currently supports Ethereum mainnet only, defaults to `0.001 ETH`, uses one serialized loopback-bound fork at a time, and has a 20-second watchdog. Upstream RPCs are used to read fork state; swap and approval transactions execute only inside Anvil. The local fork is not connected to a transaction broadcaster. Configured upstream RPC URLs are passed through a local loopback proxy rather than placed in Anvil's command-line arguments.

A sell revert after a successful buy is reported only as a possible sell restriction, not proof of a honeypot or malicious intent. A successful sell is limited to the tested account, amount, block, and route, and is not a safety verdict. Unsupported chains or pairs, unavailable RPC/simulator, missing blocks, failed buys, and timeouts are unsupported or inconclusive. The response makes no safety claim. Honeypot.is and GoPlus APIs are not integrated.

Package, lockfile, runtime, OpenAPI, service card, Dockerfile, README, and Pocket notes are aligned to v1.5.0. Docker uses a glibc-based Node image for Anvil compatibility and a Node-native healthcheck. There was no prior changelog file; `CHANGELOG.md` records this release and the v1.4.2 work retained in the repository.

## Deterministic validation

The checks run after the implementation changes:

```text
npm run check
# passed: server.js, scanner.js, pretrade.js syntax checks

npm test
# tests 23
# pass 23
# fail 0
# duration_ms 8862.751879
```

The suite covers pre-trade outcome classification, unsupported-chain and missing-block handling, source-verification fail-closed behavior, heuristic surfacing, proxy resolution, Solana account/token interpretation, request errors, cache reuse and expiry, failure non-caching, RPC fallback, owner status, the no-RPC health probe, scan timeout, and the HTTP pre-trade route. Tests use deterministic adapters; they do not establish live RPC or Pocket deployment behavior.

An optional smoke test used public read-only RPCs to fork Ethereum mainnet at block `26,676,420` and simulated a USDC/WETH Uniswap V2 buy and sell locally. It returned `sell_succeeded` with `transactionBroadcast: false`; this validates only that one route at that block and is not a token-safety conclusion.

Docker image build validation was not available because the Docker CLI is not installed in this environment; the Dockerfile itself was reviewed but not built here.

No registration, staking, deployment, commit, tag, or push was performed. No signing keys were accessed. The previously completed LINK, UNI, WLFI, and RENDER scans were not repeated as part of this refactor. No transaction was broadcast to a public chain.
