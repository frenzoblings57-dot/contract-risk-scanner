# Contract Risk Scanner

Contract Risk Scanner is a REST service for AI agents and developers who need a fast pre-action check before buying, approving, or integrating with an EVM token contract.

It examines deployed bytecode and available verified-source metadata for common control powers: owner minting, blacklist or blocklist functions, pausing, upgradeability, owner-changeable fees, and ownership status. The service is deliberately conservative: an unverified contract is never presented as safe, and bytecode matches are marked as **heuristic** rather than treated as an audit.

**Pocket service ID:** `contract-risk-scanner`  
**Supported networks:** Ethereum (`1`), Base (`8453`), and Arbitrum One (`42161`)  
**Transport:** REST / JSON  
**Backend port:** `8080`

## What the service returns

A successful scan identifies the chain, normalized contract address, verification state, block number, individual findings, and a summary risk level. Each finding contains a status, certainty, plain-language reason, and any selector evidence used.

The most important rule is the verification result:

- `verified`: the address has a Sourcify full-match record and source-aware analysis may proceed.
- `not_verified`: source verification was not found. The response is still useful for triage, but `summary.pass` is always `false`.
- `unknown`: the service cannot make a source-level conclusion.

A `pass` result means only that no known heuristic flag was detected. It is not a security audit, a guarantee of safety, or a recommendation to transact without further review.

## API

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/health` | Readiness check |
| `GET` | `/v1/health` | Pocket/RelayMiner readiness check |
| `GET` | `/v1/version` | Service identity and version |
| `GET` | `/openapi.json` | Machine-readable API contract |
| `POST` | `/v1/scan` | Scan one deployed contract |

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

The request requires `chainId` and `contractAddress`. The address must be a valid EVM address. Supported chain IDs are `1`, `8453`, and `42161`.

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

The default RPC endpoints are public endpoints for Ethereum, Base, and Arbitrum. Production operators should set reliable provider URLs with `RPC_ETHEREUM`, `RPC_BASE`, and `RPC_ARBITRUM`.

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
