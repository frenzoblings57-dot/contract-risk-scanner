# Contract Risk Scanner

Contract Risk Scanner is an evidence-first, read-only pre-trade screening service for developers and traders reviewing a token contract before interacting with it. It reports observed indicators and limitations; it never labels a token safe or proves that an address is malicious.

For EVM chains it examines deployed bytecode and available verified-source metadata for common control powers: owner minting, blacklist or blocklist functions, pausing, upgradeability, owner-changeable fees, and ownership status. Heuristic bytecode signals are still reported when source verification is unavailable. Verification uses Sourcify Server V2, verified Blockscout APIs, and optional Etherscan API V2 support. For Solana it inspects account existence, owner, executable status, SPL mint authority, freeze authority, slot, and account metadata. Findings are triage evidence, not an audit or a safety verdict.

**Pocket service ID:** `contract-risk-scanner`  
**Supported EVM networks:** Ethereum (`1`), BNB Smart Chain (`56`), Base (`8453`), Arbitrum One (`42161`), Polygon (`137`), OP Mainnet (`10`), Avalanche C-Chain (`43114`), Linea (`59144`), Scroll (`534352`), zkSync Era (`324`), and Robinhood Chain (`4663`, not served through Pocket)
**Supported non-EVM network:** Solana mainnet (`solana-mainnet`)  
**Transport:** REST / JSON  
**Backend port:** `8080`

## What the service returns

A successful `/v1/scan` identifies the chain, normalized address, verification state, block number or Solana slot, individual findings, and a summary risk level. Each finding contains a status, certainty, plain-language reason, and any selector or account evidence used. `/v1/pretrade` adds a narrowly scoped local-fork trade simulation on supported conditions.

Verification state is evidence availability, not token quality:

- `verified`: verified source metadata was found through Sourcify or a supported Blockscout explorer.
- `not_verified`: source or verified-build evidence was not found. The response remains useful for triage and can include bytecode-based heuristic signals.
- `unknown`: the service cannot make a source-level conclusion.

The legacy `summary.pass` field is not a safety verdict, audit, or recommendation to transact. A clean result can still miss custom or conditional behavior and must not be treated as evidence that a token is safe.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Readiness check |
| `GET` | `/v1/health` | Pocket/RelayMiner readiness check |
| `GET` | `/v1/health/scan-probe` | RPC-independent scanner validation probe |
| `GET` | `/v1/version` | Service identity and version |
| `GET` | `/openapi.json` | Machine-readable API contract |
| `POST` | `/v1/scan` | Scan one EVM contract or Solana account/program |
| `POST` | `/v1/pretrade` | Fresh contract scan plus narrowly scoped local-fork buy/sell simulation |

Every response, including errors, is JSON.

### Scan request

```bash
curl -s http://127.0.0.1:8080/v1/scan \
  -H 'content-type: application/json' \
  -d '{
    "chainId": "1",
    "contractAddress": "0x0000000000000000000000000000000000000001"
  }' | jq
```

The request requires `chainId` and `contractAddress`. EVM addresses must be valid checksummed-compatible addresses. Solana addresses must be valid base58 public keys. See `GET /v1/version` for the authoritative runtime chain list.

### Pre-trade request and simulation scope

```bash
curl -s http://127.0.0.1:8080/v1/pretrade \
  -H 'content-type: application/json' \
  -d '{"chainId":"1","contractAddress":"0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"}' | jq
```

The pre-trade route always requests a fresh contract scan (it bypasses the successful-result cache). Only Ethereum mainnet (`chainId: "1"`) is simulated, and only a Uniswap V2 pair against canonical WETH is tested. The service forks the exact block returned by the scan into a disposable, loopback-bound Anvil node and attempts a buy with `0.001 ETH`, token approval, and a sell through Uniswap V2 Router02. External RPC calls are reads used to load fork state; simulated swaps and approval execute only inside the local fork. `transactionBroadcast` is always `false` for simulation results.

Interpret outcomes narrowly. `sell_reverted_after_buy` means the tested simulated sell reverted after a buy and is a possible restriction signal, not proof of a honeypot or malicious intent. `sell_succeeded` applies only to the tested amount, account, block, and route; it is not a safety guarantee. A failed buy, unsupported chain, missing pair or block, RPC/simulator failure, or timeout is inconclusive. The simulation is serialized to one local fork at a time and has a 20-second watchdog; scans retain their 20-second overall limit and four-scan concurrency limit.

Solana example:

```bash
curl -s http://127.0.0.1:8080/v1/scan \
  -H 'content-type: application/json' \
  -d '{"chainId":"solana-mainnet","contractAddress":"EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"}' | jq
```

Example response for a contract without deployed bytecode:

```json
{
  "ok": false,
  "error": {
    "code": "NO_CONTRACT",
    "message": "No deployed contract bytecode exists at this address."
  }
}
```

Example response for an unverified deployed contract:

```json
{
  "ok": true,
  "chain": "Base",
  "chainId": "8453",
  "address": "0x...",
  "blockNumber": 72691452,
  "verification": {
    "verified": false,
    "status": "not_verified",
    "message": "Verified source was not found in verified-source providers; this result is not a pass."
  },
  "findings": [
    {
      "id": "source-verification",
      "label": "Verified source",
      "status": "unknown",
      "certainty": "definitive",
      "reason": "Source verification is unavailable, so source-level conclusions are withheld.",
      "evidence": {}
    }
  ],
  "summary": {
    "riskLevel": "unknown",
    "pass": false,
    "reason": "Unverified contracts never receive a pass."
  }
}
```

## Findings

| Finding | Meaning |
|---|---|
| `owner-power` | Common owner or admin getter selector detected |
| `owner-mint` | Common mint-related selector detected |
| `blacklist` | Common blacklist or blocklist selector detected |
| `pausable` | Common pause/unpause selector detected |
| `upgradeable` | Common upgrade selector detected in runtime bytecode |
| `owner-fee` | Common fee setter selector detected |
| `ownership` | When `owner()` is detected, reports `active` for a nonzero owner (flagged for review) or `renounced` for the zero address; otherwise status is unknown/not detected |

The current implementation uses opcode-aware selector extraction and verified-source provider state. For ownership it calls `owner()` on-chain when that getter is present in the scanned runtime bytecode: a nonzero owner is a review signal, while a zero address is reported as renounced. It intentionally does not claim that selector presence proves authorization, exploitability, or malicious intent.

Before EVM analysis, the scanner resolves EIP-1967 implementation slots and beacon proxies recursively up to five levels. If a beacon or proxy cannot be resolved safely, the response is `securityStatus: unknown` with `passReason: proxy_unresolved`; it does not analyze the proxy shell and issue a false approval. The response includes the `proxy` object so the operator can see whether the target was direct, an EIP-1967 proxy, a beacon, or unresolved.

## Verification providers

For EVM targets, the service tries providers in this order: Etherscan API V2, the unified Blockscout API, the chain's Blockscout instance, and Sourcify. Set the provider keys at runtime; never commit them:

```bash
export ETHERSCAN_API_KEY="..."
export BLOCKSCOUT_API_KEY="..."
```

Etherscan V2 is the most practical primary provider for Ethereum, BNB Smart Chain, Base, Arbitrum, Polygon, Optimism, and other supported EVM networks. Blockscout provides a second multi-chain path. Without either key, public instance access may be rate-limited or blocked, and the scanner may return an explicit unknown result even when the contract exists.

The response includes `verification.providerAttempts`, so operators can see whether a provider was not configured, not verified, unreachable, or blocked. This is diagnostic information, not a reason to treat an unverified contract as safe.

## Reading the result correctly

Start with `summary.headline` (what was found) and `summary.nextStep` (what to do).

`pass: false` is an approval-gate result, not a maliciousness verdict; likewise, `isMalicious: false` means the service did not positively classify the address as malicious, not that it is safe. The response separates evidence availability from review signals:

```json
{
  "securityStatus": "unknown",
  "isMalicious": false,
  "summary": {
    "pass": false,
    "passReason": "verification_unavailable"
  }
}
```

`securityStatus: unknown` means there is not enough evidence for a stronger conclusion. `securityStatus: review_required` means heuristic or native-control findings need review. The service does not claim `isMalicious: true` from selector or authority presence alone and never returns a safety guarantee.

## Run locally

Requirements: Node.js 22 or newer.

```bash
npm install
npm run check
npm test
npm start
```

Then check readiness:

```bash
curl http://127.0.0.1:8080/health
```

The tracked default RPC endpoints use Pocket Network for Ethereum, BNB Smart Chain, Base, Arbitrum, Polygon, Optimism, Avalanche, Linea, Scroll, zkSync Era, and Solana. Robinhood Chain uses `https://rpc.mainnet.chain.robinhood.com` by default, which is not a Pocket endpoint. Operators can override it with `RPC_ROBINHOOD`. Production operators can override each chain with `RPC_ETHEREUM`, `RPC_BSC`, `RPC_BASE`, `RPC_ARBITRUM`, `RPC_POLYGON`, `RPC_OPTIMISM`, `RPC_AVALANCHE`, `RPC_LINEA`, `RPC_SCROLL`, `RPC_ZKSYNC`, `RPC_ROBINHOOD`, and `RPC_SOLANA`. Give an override a comma-separated ordered list to enable failover, for example `RPC_BASE="https://primary.example,https://backup.example"`; optionally add comma-separated `RPC_BASE_FALLBACKS` URLs after the primary list. Pocket endpoints remain the defaults; for production Ethereum pre-trade simulations, configure a supplier-owned `RPC_ETHEREUM` and retain Pocket in `RPC_ETHEREUM_FALLBACKS` or use another independent provider as fallback. The scanner tries the next configured endpoint after an RPC error or per-endpoint timeout, with a 20-second overall scan limit and a maximum of four concurrent scans. Set `ETHERSCAN_API_KEY` to enable Etherscan API V2 source verification across supported EVM chains; the key is never returned in responses.

## Docker

```bash
docker build -t contract-risk-scanner:1.5.1 .
docker run --rm -p 8080:8080 \
  -e RPC_ETHEREUM="https://your-ethereum-rpc" \
  -e RPC_BASE="https://your-base-rpc" \
  -e RPC_ARBITRUM="https://your-arbitrum-rpc" \
  contract-risk-scanner:1.5.1
```

The image runs as an unprivileged user and includes a Docker health check against `/health`.

## Pocket service package

This repository contains the pieces needed for a Pocket service implementation:

- [`service-card.json`](./service-card.json) — service metadata, REST operations, and functional probes.
- [`openapi.json`](./openapi.json) — API contract for clients and agent tooling.
- [`POCKET.md`](./POCKET.md) — registration, supplier, RelayMiner, and proof checklist.
- [`relayminer-service.example.yaml`](./relayminer-service.example.yaml) — REST backend routing example.
- [`PROOF.md`](./PROOF.md) — local verification status and the distinction between backend proof and on-chain proof.

The service is designed as a stateless REST backend behind Pocket’s HA RelayMiner. This repository does not contain wallet keys, mnemonics, or deployment credentials.

## Limitations

This is an evidence-triage service, not an audit. It may miss custom selectors, inherited behavior, proxy implementation details, access-control bugs, malicious initialization, economic attacks, and conditional behavior not triggered by the one tested trade. The local-fork test supports only Ethereum mainnet Uniswap V2 WETH pairs and can be affected by RPC data or simulator limitations. No Honeypot.is or GoPlus API is integrated. Inspect available source and use independent security review before a high-impact transaction.

## License

MIT
