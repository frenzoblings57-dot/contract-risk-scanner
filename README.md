# Contract Risk Scanner

Contract Risk Scanner is a REST service for AI agents and developers who need a fast pre-action check before buying, approving, or integrating with a token contract or on-chain program.

For EVM chains it examines deployed bytecode and available verified-source metadata for common control powers: owner minting, blacklist or blocklist functions, pausing, upgradeability, owner-changeable fees, and ownership status. Verification uses Sourcify first, a Blockscout-compatible explorer fallback, and optional Etherscan API V2 support. For Solana it inspects account existence, owner, executable status, SPL mint authority, freeze authority, slot, and account metadata. The service is deliberately conservative: an unverified contract or program is never presented as safe, and bytecode matches are marked as **heuristic** rather than treated as an audit.

**Pocket service ID:** `contract-risk-scanner`  
**Supported EVM networks:** Ethereum (`1`), BNB Smart Chain (`56`), Base (`8453`), Arbitrum One (`42161`), Polygon (`137`), OP Mainnet (`10`), Avalanche C-Chain (`43114`), Linea (`59144`), Scroll (`534352`), zkSync Era (`324`), and Robinhood Chain (`4663`)  
**Supported non-EVM network:** Solana mainnet (`solana-mainnet`)  
**Transport:** REST / JSON  
**Backend port:** `8080`

## What the service returns

A successful scan identifies the chain, normalized address, verification state, block number or Solana slot, individual findings, and a summary risk level. Each finding contains a status, certainty, plain-language reason, and any selector or account evidence used.

The most important rule is the verification result:

- `verified`: verified source metadata was found through Sourcify or a supported Blockscout explorer.
- `not_verified`: source or verified-build evidence was not found. The response is still useful for triage, but `summary.pass` is always `false`.
- `unknown`: the service cannot make a source-level conclusion.

A `pass` result means only that no known heuristic flag was detected. It is not a security audit, a guarantee of safety, or a recommendation to transact without further review.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Readiness check |
| `GET` | `/v1/health` | Pocket/RelayMiner readiness check |
| `GET` | `/v1/version` | Service identity and version |
| `GET` | `/openapi.json` | Machine-readable API contract |
| `POST` | `/v1/scan` | Scan one EVM contract or Solana account/program |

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
    "message": "Verified source was not found in Sourcify full-match records; this result is not a pass."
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
| `ownership` | Ownership renouncement cannot be proven from selector presence alone |

The current implementation uses deterministic bytecode selector heuristics and Sourcify verification state. It intentionally does not claim that selector presence proves authorization, exploitability, or malicious intent.

Before EVM analysis, the scanner resolves EIP-1967 implementation slots and beacon proxies recursively up to three levels. If a beacon or proxy cannot be resolved safely, the response is `securityStatus: unknown` with `passReason: proxy_unresolved`; it does not analyze the proxy shell and issue a false approval. The response includes the `proxy` object so the operator can see whether the target was direct, an EIP-1967 proxy, a beacon, or unresolved.

## Verification providers

For EVM targets, the service tries providers in this order: Etherscan API V2, the unified Blockscout API, the chain's Blockscout instance, and Sourcify. Set the provider keys at runtime; never commit them:

```bash
export ETHERSCAN_API_KEY="..."
export BLOCKSCOUT_API_KEY="..."
```

Etherscan V2 is the most practical primary provider for Ethereum, BNB Smart Chain, Base, Arbitrum, Polygon, Optimism, and other supported EVM networks. Blockscout provides a second multi-chain path. Without either key, public instance access may be rate-limited or blocked, and the scanner may return an explicit unknown result even when the contract exists.

The response includes `verification.providerAttempts`, so operators can see whether a provider was not configured, not verified, unreachable, or blocked. This is diagnostic information, not a reason to treat an unverified contract as safe.

## Reading the result correctly

`pass: false` is an approval-gate result, not a maliciousness verdict. The response separates these concepts:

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

`securityStatus: unknown` means there is not enough verified evidence. `securityStatus: review_required` means heuristic or native-control findings need review. The service does not claim `isMalicious: true` from selector or authority presence alone.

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

The default RPC endpoints are public endpoints for the supported networks. Production operators should set reliable provider URLs with `RPC_ETHEREUM`, `RPC_BSC`, `RPC_BASE`, `RPC_ARBITRUM`, `RPC_POLYGON`, `RPC_OPTIMISM`, `RPC_AVALANCHE`, `RPC_LINEA`, `RPC_SCROLL`, `RPC_ZKSYNC`, `RPC_ROBINHOOD`, and `RPC_SOLANA` as appropriate. Set `ETHERSCAN_API_KEY` to enable Etherscan API V2 source verification across supported EVM chains; the key is never returned in responses. Robinhood Chain is treated as an EVM network; its public RPC may be rate-limited, so an operator-supplied endpoint is recommended.

## Docker

```bash
docker build -t contract-risk-scanner:1.0.0 .
docker run --rm -p 8080:8080 \
  -e RPC_ETHEREUM="https://your-ethereum-rpc" \
  -e RPC_BASE="https://your-base-rpc" \
  -e RPC_ARBITRUM="https://your-arbitrum-rpc" \
  contract-risk-scanner:1.0.0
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

This is an evidence-triage service, not an audit. It may miss custom selectors, inherited behavior, proxy implementation details, access-control bugs, malicious initialization, economic attacks, and risks that require transaction simulation or source-level control-flow analysis. Always inspect the verified source and use independent security review before a high-impact transaction.

## License

MIT
