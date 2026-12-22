# v1.5.2 proof status

Release: `v1.5.2`

Service: `contract-risk-scanner`

## Scope and implementation

Contract Risk Scanner is an evidence-first, read-only contract and token screening service across 11 supported EVM chains and Solana mainnet. It reports source-verification state, bytecode/account indicators, and review signals. The v1.5.2 service is scan-only: it does not perform trade simulation, does not run Anvil, and does not broadcast transactions. Every response is a JSON object.

## Deterministic validation

The v1.5.2 checks pass locally:

```text
npm run check
# passed: server.js and scanner.js syntax checks

npm test
# tests 17
# pass 17
# fail 0
```

The suite covers unsupported-chain and malformed-request handling, source-verification fail-closed behavior, heuristic surfacing, proxy resolution, Solana account and Token-2022 interpretation, request errors, cache reuse and expiry, failure non-caching, RPC fallback, owner status, the no-RPC health probe, and scan timeout behavior. Tests use deterministic adapters and do not by themselves establish live RPC or Pocket deployment behavior.

## Operator validation

The operator confirmed that the v1.5.2 Docker build, container health check, and live scans pass across all 11 EVM chains plus Solana. The service is deployed on Pocket Mainnet through Organic.

## Pocket Mainnet evidence

- Service Explorer: https://explorer.pocket.network/service/contract-risk-scanner
- Application Explorer: https://explorer.pocket.network/account/pokt19lntyfe9u0299aglq6s87267fmczdnqqa94t3p
- Repository: https://github.com/frenzoblings57-dot/contract-risk-scanner
- Release: https://github.com/frenzoblings57-dot/contract-risk-scanner/releases/tag/v1.5.2
- OpenAPI: https://raw.githubusercontent.com/frenzoblings57-dot/contract-risk-scanner/v1.5.2/openapi.json

The application account is staked for `contract-risk-scanner` and the Explorer reports four relays served, `0.08 POKT` spent and settled, with the latest settlement at block `1,061,993`.

## Operational boundaries

The service does not declare tokens safe, prove maliciousness, provide an audit, or broadcast transactions. It depends on configured upstream RPC access and source-verification providers. No wallet keys, mnemonics, transaction-signing material, or RPC credentials are stored in this repository.
