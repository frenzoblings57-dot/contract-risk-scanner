# Pocket service checklist

This repository contains the implementation package for the proposed Pocket service `contract-risk-scanner`. It does not register, stake, or deploy the service. Those actions belong to the operator and require live Pocket network state, funded wallets, and a persistent host.

## Service metadata

- Service ID: `contract-risk-scanner`
- Card: [`service-card.json`](./service-card.json)
- OpenAPI: [`openapi.json`](./openapi.json)
- Backend port: `8080`
- REST operations: `GET /health`, `GET /v1/health`, `GET /v1/version`, `POST /v1/scan`

## Registration sequence

Before registration, use Pocket’s current official tooling to check whether the service ID is available, validate the card, and read the live MainNet service-registration parameters. Register the service from the service-owner wallet using the current `pocketd` command and live gas settings. Do not copy prices, gas, minimum stake, or network heights from this repository.

The service card is descriptive metadata. It is not proof of registration and does not contain a transaction hash.

## Supplier sequence

Build the image and run it on a persistent host:

```bash
docker build -t contract-risk-scanner:1.0.0 .
docker run -d --name contract-risk-scanner \
  --restart unless-stopped \
  -p 127.0.0.1:8080:8080 \
  contract-risk-scanner:1.0.0
```

Configure Pocket’s HA RelayMiner with the REST backend example in [`relayminer-service.example.yaml`](./relayminer-service.example.yaml). Put TLS and the public endpoint in front of the RelayMiner, not in this application container. Keep RelayMiner health and metrics ports private.

Stake or update a Supplier for `contract-risk-scanner` using the operator’s own wallet, wait for the service activation boundary, and confirm the Supplier state from the chain before relay testing.

## Relay proof sequence

Use a funded Pocket Application for the service and send a real `POST /v1/scan` request through the approved Pocket relay path. Record the successful response, session details, claim transaction, and Explorer URL. A direct request to the backend proves only that the application works; it does not prove Pocket routing.

The owner/operator key, Application key, server credentials, and on-chain transaction hashes must never be committed to this repository.

## Local proof

Run `npm run check` and `npm test`. The checked-in `live-scan-base-usdc.json` is a backend-level scan artifact. `PROOF.md` explains exactly what it proves and what it does not prove. It is not a MainNet registration or Pocket relay claim.
