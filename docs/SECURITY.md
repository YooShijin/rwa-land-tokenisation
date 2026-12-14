# Security Review

This document records the static analysis results, the manual review findings and the risks that remain. The contracts have not been audited by a third party.

## How to reproduce

| Check | Command | Result |
|:-|:-|:-|
| Contract tests | `npm test` | 80 passing |
| Coverage | `npm run coverage` | 100% statements, branches, functions and lines |
| Gas report | `npm run gas` | Written to `contracts/gas-report.txt` |
| Slither 0.11.6 | Run `slither .` inside `contracts/` after `pip install slither-analyzer` | 0 findings |

Slither also runs in CI on every push. The SARIF result is uploaded to GitHub code scanning, and the build fails on a medium or high finding. `contracts/slither.config.json` excludes OpenZeppelin (`node_modules`) and the reentrancy test helper in `contracts/contracts/test`.

## Slither findings

The first run on the original contracts reported no high, one medium and two low findings. All three are fixed.

| Finding | Severity | Location | Decision |
|:-|:-|:-|:-|
| `incorrect-equality` | Medium | `LandToken.assetOf` | Fixed. The existence check compared a timestamp with zero. It now checks the id against `assetCount` |
| `timestamp` | Low | `LandToken.assetOf` | Fixed by the same change |
| `reentrancy-events` | Low | `LandMarketplace.createOffering` | Fixed. The function now has `nonReentrant` like every other function that moves value |

## Manual review findings

Static analysis does not understand the business rules, so these were found by reading the code and writing tests.

| Finding | Severity | Impact | Fix |
|:-|:-|:-|:-|
| A bank payout could be made twice | High | Replaying a paid redemption with its burn hash in upper case, or retrying a failed payout twice at once, sent a second bank transfer. This was in the issuer service, not in the contracts, and needed an issuer or service credential | Hashes are stored in lower case, and a retry claims the record in one atomic update |
| A revoked investor could still sell | Medium | Units listed before a KYC revocation stayed on sale, and the revoked seller received stablecoin for them | `buyListing` now rejects the trade with `NotVerified(seller)` |
| Escrowed units of a revoked investor were locked | Medium | Neither the seller nor the operator could cancel the listing while the seller was revoked, because the land token rejects transfers to an unverified wallet | `recoverListing` lets the operator move the units to the firm treasury. It only works while the seller is not verified, and emits `ListingRecovered` with the seller, so the claim stays traceable |
| Missing zero address checks | Low | A marketplace deployed with a wrong argument could not be repaired, because its addresses are immutable | The constructor rejects zero addresses |

## Reentrancy

ERC-1155 transfers call the receiver, so a buyer contract gets control in the middle of a purchase. The marketplace updates its state before any transfer, and every function that moves value is `nonReentrant`. A test helper calls back into the marketplace from `onERC1155Received` against all thirteen of these functions, and every attempt fails with `ReentrancyGuardReentrantCall`.

## Permit signatures

The `WithPermit` functions ignore a failed `permit` call on purpose, because anyone can submit a visible signature first and make the second call fail. This is safe for two reasons: the payment is always pulled from `msg.sender`, so a signature can only pay for a trade that its owner sends, and `transferFrom` still requires the allowance. Tests cover expired, foreign, replayed and front run signatures, and a signature for the wrong amount.

## Accepted risks

| Risk | Reason it is accepted |
|:-|:-|
| The firm controls recovered units | `recoverListing` moves units to the treasury, and returning value to the investor is an off chain legal step. An agent holds a similar forced transfer power under ERC-3643 |
| Each admin role is a single key | Suitable for a local demo. Production should use a multisig and a timelock |
| The issuer can freeze, wipe and pause | Required by the challenge for a regulated stablecoin. Every action emits an event |
| The issuer attests its own reserve | The contract limits minting to the attested amount, but it cannot check the bank itself. `ATTESTOR_ROLE` is separate from minting, so production can give it to an independent auditor. The report hash and time are public, so an old or false report can be detected |
| Units sent directly to the marketplace are stuck | The marketplace accepts ERC-1155 transfers that are not part of a listing. The platform never does this, and only a verified holder can lose their own units this way |
| A new treasury needs setup | After `setTreasury`, the new treasury must be verified and must approve the marketplace before offerings work |
