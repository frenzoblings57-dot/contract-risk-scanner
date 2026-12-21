# Contract Risk Scanner report

The fixed scanner is pushed to GitHub as `v1.5.0` and passes all 25 automated tests. The code now accepts Sourcify `exact_match` responses and adds plain-language `summary.headline` and `summary.nextStep` fields. A post-fix live rescan was attempted through Pocket Network, but all five requests timed out, so the earlier successful token findings remain the latest completed token evidence and are not presented as new post-fix results.

## Release under review

- Repository: [frenzoblings57-dot/contract-risk-scanner][1]
- Branch: `master`
- Commit: `f1bdbf0` (`Fix Sourcify exact_match, clarify results`)
- Tag: `v1.5.0`
- Package version: `1.5.0`
- Test date: `2026-12-21`

The release is available at [GitHub commit f1bdbf0][2].

## Changes in this release

The scanner now treats both `match` and `exact_match` as verified Sourcify results. This prevents a verified contract from being incorrectly reported as unverified when Sourcify uses the newer match value.

Every result with a summary now includes:

- `summary.headline`: a plain-English statement of what the result means.
- `summary.nextStep`: a plain-English statement of what to do next.

The OpenAPI schema and README document these fields. The test suite includes coverage for both Sourcify match formats.

## Pocket RPC configuration

The tracked scanner defaults use Pocket Network for every Pocket-supported chain:

| Network | Pocket endpoint |
|---|---|
| Ethereum | `https://eth.api.pocket.network` |
| BNB Smart Chain | `https://bsc.api.pocket.network` |
| Base | `https://base.api.pocket.network` |
| Arbitrum One | `https://arb-one.api.pocket.network` |
| Polygon | `https://poly.api.pocket.network` |
| OP Mainnet | `https://op.api.pocket.network` |
| Avalanche C-Chain | `https://avax.api.pocket.network` |
| Linea | `https://linea.api.pocket.network` |
| Scroll | `https://scroll.api.pocket.network` |
| zkSync Era | `https://zksync-era.api.pocket.network` |
| Solana mainnet | `https://solana.api.pocket.network` |

Endpoint probes previously returned valid responses for all eleven configured networks. Pocket’s current public supported-chain list does not include Robinhood Chain, so the scanner keeps Robinhood as an operator-supplied override rather than assigning a non-Pocket endpoint. [3]

## Automated validation

The release passed the complete test suite:

```text
25 tests passed
0 failed
0 skipped
```

The two new tests verify that both `match` and `exact_match` Sourcify responses are accepted and produce a plain-language headline.

## Post-fix live rescan

After commit `f1bdbf0`, the five token requests were run with `https://eth.api.pocket.network` through the scanner’s eight-second scan limit. Each request returned:

```json
{
  "ok": false,
  "error": {
    "code": "RPC_ERROR",
    "message": "All configured EVM RPC endpoints failed.",
    "detail": "RPC_TIMEOUT"
  }
}
```

The timeout affected LINK, UNI, AAVE, WLFI, and RENDER. Because no contract response was produced, the post-fix attempt provides no new verification, proxy, finding, or security decision for any token.

## Latest completed five-token evidence

The table below records the latest successful five-token run. It was completed through Pocket RPC before the fix commit, at commit `a621974`. The fix changes source-match interpretation and adds explanation fields; it does not change the underlying proxy or selector rules.

| Token | Address | Block | Source status | Proxy | Decision | Plain meaning |
|---|---|---:|---|---|---|---|
| LINK | `0x514910771AF9Ca656af840dff83E8264EcF986CA` | 26,676,575 | Verified by Sourcify V2 | Direct | `no_known_flags_found` | No known warning signs found; review source or an independent audit before a high-value transaction. |
| UNI | `0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984` | 26,676,575 | Verified by Sourcify V2 | Direct | `review_required` | Manual review is needed because a possible mint surface was detected. |
| AAVE | `0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9` | 26,676,575 | Not verified | EIP-1967 | `unknown` | Treat as unapproved until source is confirmed and the proxy implementation is reviewed. |
| WLFI | `0xda5e1988097297dcdc1f90d4dfe7909e847cbef6` | 26,676,576 | Not verified | EIP-1967 | `unknown` | Treat as unapproved until source, owner control, blacklist behavior, and proxy administration are reviewed. |
| RENDER | `0x6de037ef9ad2725eb40118bb1702EBb27e4Aeb24` | 26,676,576 | Verified by Sourcify V2 | Legacy | `review_required` | Manual review is needed because an active owner and upgradeable legacy proxy were detected. |

### LINK

The scanner confirmed verified source through Sourcify V2 and classified LINK as a direct contract. It detected no known owner/admin, mint, blacklist, pause, upgrade, fee-setter, or ownership signals.

Expected plain-language result:

```text
headline: No known warning signs found. This is not a safety guarantee.
nextStep: Review the source or an independent audit before a high-value transaction.
```

### UNI

The scanner confirmed verified source and classified UNI as a direct contract. It detected the mint-related selector `0x40c10f19`.

Expected plain-language result:

```text
headline: Needs a manual review. Signals seen: Possible mint surface.
nextStep: Check who controls these powers and what limits apply.
```

The selector is a heuristic bytecode signal. The scan did not establish who can call the function or whether minting is restricted.

### AAVE

The scanner resolved an EIP-1967 proxy:

```text
Proxy:         0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9
Implementation: 0x5D4Aa78B08Bc7C530e21bf7447988b1Be7991322
```

Verified source was not confirmed. The proxy was flagged as upgradeable. The result was `unknown` because source-level conclusions were unavailable.

Expected plain-language result:

```text
headline: Could not finish the check, so treat this as unapproved. Signals seen: Upgradeable proxy or selector.
nextStep: Confirm the source on a block explorer, then rescan.
```

### WLFI

The scanner resolved an EIP-1967 proxy:

```text
Proxy:         0xdA5e1988097297dCdc1f90D4dFE7909e847CBeF6
Implementation: 0x73FE14fF5A25e4363a72828cccD8444f0748FDE7
```

Verified source was not confirmed. The scanner detected an owner/admin selector, a blacklist-related selector, an upgradeable proxy, and an active owner:

```text
Owner: 0x5be9a4959308A0D0c7bC0870E319314d8D957dBB
```

The result was `unknown` because source-level conclusions were unavailable.

Expected plain-language result:

```text
headline: Could not finish the check, so treat this as unapproved. Signals seen: Possible owner/admin surface, Possible blacklist/blocklist surface, Upgradeable proxy or selector, Ownership status.
nextStep: Confirm the source on a block explorer, then rescan.
```

### RENDER

The scanner resolved a legacy proxy:

```text
Proxy:         0x6De037ef9ad2725EB40118Bb1702EBb27e4Aeb24
Implementation: 0x1a1fdf27c5e6784d1cEbF256A8A5Cc0877e73Af0
```

Sourcify confirmed verified source. The scanner detected an active owner and upgradeability:

```text
Owner: 0xDE68d53200577005CB716Aaff0523b11a62084e8
```

Expected plain-language result:

```text
headline: Needs a manual review. Signals seen: Possible owner/admin surface, Upgradeable proxy or selector, Ownership status.
nextStep: Check who controls these powers and what limits apply.
```

## Deployment state

The GitHub `master` branch contains commit `f1bdbf0`, and tag `v1.5.0` points to that commit. The code and tests are pushed. The ignored local `.env` file is not stored in Git; deployments must configure their runtime environment with the Pocket endpoints separately or rely on the tracked defaults.

The latest post-fix live scan attempt was inconclusive because Pocket RPC requests timed out within the scanner limit. A successful production deployment should monitor RPC timeout rates and provide an operator-configured Pocket endpoint or a Pocket-backed service with sufficient capacity.

## References

[1]: https://github.com/frenzoblings57-dot/contract-risk-scanner "Contract Risk Scanner public GitHub repository"
[2]: https://github.com/frenzoblings57-dot/contract-risk-scanner/commit/f1bdbf0 "Fix Sourcify exact_match, clarify results"
[3]: https://docs.pocket.network/developers/supported-chains/ "Pocket Network public RPC supported chains"
