# Changelog

## 1.5.2 — 2026-12-22

- Removed the `/v1/pretrade` trade-simulation route and bundled Anvil dependency for a lower-cost, scan-only Mainnet service.
- Updated the OpenAPI contract, Pocket service card, operator documentation, and runtime version. Every response is a JSON object.

## 1.5.1 — 2026-12-21

- Corrected the Solana Token-2022 program ID and parsed extensions after the mint account-type byte at offset 165, restoring Permanent Delegate detection.
- Added `ca-certificates` to the Docker image so Anvil can start for `/v1/pretrade`.
- Kept Pocket Network as the default RPC while supporting ordered provider-specific RPC fallback lists through `RPC_<CHAIN>` and `RPC_<CHAIN>_FALLBACKS`.
- Hardened chain lookup against inherited object properties such as `__proto__`.

## 1.5.0 — 2026-12-21

- Reframed the service as evidence-first, read-only pre-trade screening; heuristic bytecode signals are surfaced even when verified source is unavailable, with explicit limitations.
- Added `POST /v1/pretrade` for a fresh Ethereum mainnet scan and a local-only Uniswap V2 WETH-pair buy/approve/sell simulation on a disposable Anvil fork fixed at the scan block.
- Made unsupported chains, absent pairs, missing blocks, simulator errors, and timeouts inconclusive; a sell revert is only a possible restriction signal and a successful test is not a safety verdict.
- Bound local fork execution to loopback, serialized fork processes, added a simulation watchdog, and proxied configured upstream RPC reads through localhost so RPC URLs do not appear in Anvil arguments or its environment. Added tested Ethereum fallback endpoints and validation that skips non-JSON-RPC upstream responses.
- Updated package, API, service-card, Docker, and operator documentation to v1.5.0. No Honeypot.is or GoPlus API is integrated.

## 1.4.2

Added ordered RPC failover and a 45-second successful-result cache without caching failures; retained the eight-second scan deadline and four-scan concurrency limit. Replaced the upstream-dependent health probe with a deterministic no-RPC probe, added ownership review signals, removed the stale Base USDC artifact reference, and synchronized v1.4.2 metadata.
