# Contract Risk Scanner report

The scanner’s global scan limit is now 20 seconds and each RPC attempt can run for up to 8 seconds. The change is pushed to `master` at commit `2277f20`. The existing `v1.5.0` tag was not moved. The fresh five-token run completed successfully for all five tokens through Pocket Ethereum RPC.

## Build and validation

- Repository: [frenzoblings57-dot/contract-risk-scanner][1]
- Branch: `master`
- Current commit: `2277f2009d3e900d107fa522678dbf2d9ecc2baf`
- Previous release tag: `v1.5.0` at `f1bdbf04d1e4f21065d4419b918dc24769cf518a`
- Package version: `1.5.0`
- Test result: **25 passed, 0 failed**
- Scan mode: `fresh: true`
- Ethereum RPC: `https://eth.api.pocket.network`
- Scan date: `2026-12-21`

The timeout and documentation commit is [available on GitHub][2].

## Code changes

`MAX_SCAN_MS` changed from `8000` to `20000` milliseconds. `MAX_RPC_ATTEMPT_MS` changed from `2200` to `8000` milliseconds.

The README now describes the 20-second scan limit. It also states that Robinhood Chain uses `https://rpc.mainnet.chain.robinhood.com` by default, which is not a Pocket endpoint. Operators can override Robinhood with `RPC_ROBINHOOD`.

The scanner continues to use Pocket Network defaults for Ethereum, BNB Smart Chain, Base, Arbitrum, Polygon, Optimism, Avalanche, Linea, Scroll, zkSync Era, and Solana.

## Fresh five-token results

These are the actual results returned by the scanner with `fresh: true`.

| Token | Block | Verification | Proxy | Security status | Decision | Plain-language result |
|---|---:|---|---|---|---|---|
| LINK | 26,676,646 | Sourcify V2 `match` | Direct | `no_known_flags` | `no_known_flags_found` | No known warning signs found. This is not a safety guarantee. |
| UNI | 26,676,647 | Sourcify V2 `match` | Direct | `review_required` | `review_required` | Needs manual review because a possible mint surface was detected. |
| AAVE | 26,676,647 | Sourcify V2 `exact_match` | EIP-1967 | `review_required` | `review_required` | Needs manual review because an upgradeable proxy was resolved. |
| WLFI | 26,676,648 | Sourcify V2 `exact_match` | EIP-1967 | `review_required` | `review_required` | Needs manual review because owner/admin, blacklist, upgradeability, and active ownership signals were detected. |
| RENDER | 26,676,650 | Sourcify V2 `match` | Legacy | `review_required` | `review_required` | Needs manual review because an active owner and upgradeable legacy proxy were detected. |

### LINK

Contract: `0x514910771AF9Ca656af840dff83E8264EcF986CA`

The scanner confirmed verified source through Sourcify V2 with `match`. It classified LINK as a direct contract. No known owner/admin, mint, blacklist, pause, upgrade, fee-setter, or ownership signals were detected.

```text
securityStatus: no_known_flags
summary.decision: no_known_flags_found
summary.headline: No known warning signs found. This is not a safety guarantee.
summary.nextStep: Review the source or an independent audit before a high-value transaction.
```

### UNI

Contract: `0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984`

The scanner confirmed verified source through Sourcify V2 with `match`. It classified UNI as a direct contract. It detected the mint-related selector `0x40c10f19`.

```text
securityStatus: review_required
summary.decision: review_required
summary.headline: Needs a manual review. Signals seen: Possible mint surface.
summary.nextStep: Check who controls these powers and what limits apply.
```

The selector is a heuristic bytecode signal. The scan did not establish who can call the function or whether minting is restricted.

### AAVE

Contract: `0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9`

The scanner confirmed verified source through Sourcify V2 with `exact_match`. It resolved this EIP-1967 proxy:

```text
Proxy:         0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9
Implementation: 0x5D4Aa78B08Bc7C530e21bf7447988b1Be7991322
```

The upgradeable proxy was the only flagged finding in the returned result.

```text
securityStatus: review_required
summary.decision: review_required
summary.headline: Needs a manual review. Signals seen: Upgradeable proxy or selector.
summary.nextStep: Check who controls these powers and what limits apply.
```

### WLFI

Contract: `0xda5e1988097297dcdc1f90d4dfe7909e847cbef6`

The scanner confirmed verified source through Sourcify V2 with `exact_match`. It resolved this EIP-1967 proxy:

```text
Proxy:         0xdA5e1988097297dCdc1f90D4dFE7909e847CBeF6
Implementation: 0x73FE14fF5A25e4363a72828cccD8444f0748FDE7
```

The scanner detected four flagged findings:

- possible owner/admin selector: `0x8da5cb5b`
- possible blacklist selector: `0xfe575a87`
- upgradeable proxy
- active owner: `0x5be9a4959308A0D0c7bC0870E319314d8D957dBB`

```text
securityStatus: review_required
summary.decision: review_required
summary.headline: Needs a manual review. Signals seen: Possible owner/admin surface, Possible blacklist/blocklist surface, Upgradeable proxy or selector, Ownership status.
summary.nextStep: Check who controls these powers and what limits apply.
```

### RENDER

Contract: `0x6de037ef9ad2725eb40118bb1702ebb27e4aeb24`

The scanner confirmed verified source through Sourcify V2 with `match`. It resolved this legacy proxy:

```text
Proxy:         0x6De037ef9aD2725EB40118Bb1702EBb27e4Aeb24
Implementation: 0x1a1fdf27c5e6784d1cEbF256A8A5Cc0877e73Af0
```

The scanner detected an owner/admin selector, an upgradeable proxy, and an active owner:

```text
Owner: 0xDE68d53200577005CB716Aaff0523b11a62084e8
```

```text
securityStatus: review_required
summary.decision: review_required
summary.headline: Needs a manual review. Signals seen: Possible owner/admin surface, Upgradeable proxy or selector, Ownership status.
summary.nextStep: Check who controls these powers and what limits apply.
```

## Raw output

The complete JSON returned by the fresh scan is stored in [FIXED-FIVE-TOKEN-OUTPUTS.json][3].

The scanner reports evidence and review signals. It does not provide an audit, a safety guarantee, or a maliciousness verdict from selector presence alone.

## References

[1]: https://github.com/frenzoblings57-dot/contract-risk-scanner "Contract Risk Scanner public GitHub repository"
[2]: https://github.com/frenzoblings57-dot/contract-risk-scanner/commit/2277f20 "Increase scan timeout and clarify Robinhood RPC"
[3]: https://github.com/frenzoblings57-dot/contract-risk-scanner/blob/master/FIXED-FIVE-TOKEN-OUTPUTS.json "Fresh five-token scanner JSON output"
