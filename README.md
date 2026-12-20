# Contract Risk Scanner

Pocket Network REST backend for a fast pre-action smart-contract safety check. The approved service scope is `contract-risk-scanner` with `POST /v1/scan` for Ethereum (`1`), Base (`8453`), and Arbitrum (`42161`).

## API

```bash
curl -s https://SERVICE_HOST/v1/scan \
  -H 'content-type: application/json' \
  -d '{"chainId":"1","contractAddress":"0x..."}' | jq
```

Every response is JSON. `verification.status` is `not_verified` when Sourcify has no full-match source, and unverified contracts always return `summary.pass: false`. Verified responses report owner/admin, mint, blacklist/blocklist, pausable, upgradeability, fee setter, and ownership findings. Each finding has `certainty` (`definitive` or `heuristic`); bytecode selector checks are explicitly heuristic and never claim a clean audit.

Health: `GET /health` or `GET /v1/health`.

## Local development

```bash
npm install
npm run check
npm test
npm start
```

The scanner uses public EVM RPC defaults. For production, set `RPC_ETHEREUM`, `RPC_BASE`, and `RPC_ARBITRUM` to reliable providers and place the service behind TLS. Do not expose RelayMiner health or metrics ports publicly.

## Pocket deployment checklist

1. Register `contract-risk-scanner` on MainNet with `pocketd tx service add-service` and a service card/metadata.
2. Deploy this container as the REST backend on a persistent host.
3. Configure Pocket RelayMiner with a `rest` backend URL pointing at this service's `/v1/health` check, plus MainNet chain ID `pocket` and block time `60`.
4. Configure a TLS reverse proxy. The public URL becomes the Supplier's `publicly_exposed_url`.
5. Create or update a funded Supplier, stake the service, and wait for activation.
6. Stake a funded test Application for exactly `contract-risk-scanner`.
7. Relay a known verified and an unverified address through `pocket-ap`; query the resulting session/claim on chain and record the Explorer transaction.

The repository intentionally does not contain keys, mnemonics, or transaction hashes.
