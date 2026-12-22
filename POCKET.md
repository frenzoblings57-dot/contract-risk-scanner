# Pocket service checklist

This repository contains a proposed Pocket service package for `contract-risk-scanner`; it does not register, stake, deploy, or activate a service. No wallet, key, or deployment credential is required for local validation.

## Service metadata

- Service ID: `contract-risk-scanner`
- Release: `1.5.2`
- Card: [`service-card.json`](./service-card.json)
- OpenAPI: [`openapi.json`](./openapi.json)
- Backend port: `8080`
- REST routes: `GET /health`, `GET /v1/health`, `GET /v1/health/scan-probe`, `GET /v1/version`, `GET /openapi.json`, `POST /v1/scan`

## Service scope

`POST /v1/scan` performs read-only contract or program screening using configured upstream RPCs and source-verification providers. Every response is a JSON object. No route declares an address safe.

The backend should run on a persistent host with adequate RPC access. The RelayMiner backend URL must be reachable from the RelayMiner itself; a Docker service name is valid only when both containers share a Docker network. Otherwise configure a host-reachable address and port. Keep RelayMiner health and metrics endpoints private.

## Validation and operational boundary

Run `npm run check` and `npm test` for local validation. The repository test suite uses deterministic fakes for contract and RPC behavior; it does not prove Pocket registration, Supplier activation, RelayMiner routing, or chain-level service claims. No live Pocket action is part of this release work.

Never commit service-owner or Application keys, mnemonics, RPC credentials, deployment secrets, or transaction-signing material. Any future registration, Supplier, deployment, or relay-verification action must be separately authorized and performed by the operator; none is performed here.
