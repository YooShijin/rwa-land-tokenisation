# Design Report: Real World Asset Tokenisation on Blockchain

## 1. Problem

A real estate firm wants to sell fractional ownership of land parcels to investors. Paper title transfers are slow, settlement risk sits with whoever pays first, and investors have no independent view of who owns what. The firm wants to:

* tokenise each land parcel into fungible units on Ethereum,
* let verified investors buy units from the firm (primary market) and from each other (secondary market),
* settle paid trades delivery versus payment (DvP), so land units and money move in one atomic step or not at all,
* buy units back through redemption windows, also DvP,
* use a regulated stablecoin for payment, issued by a separate Stablecoin Issuer that holds fiat in Apache Fineract and can freeze accounts and pause the token.

The challenge is staged in three phases: free issuance and trading (Phase 1), stablecoin with DvP (Phase 2) and fiat rails through Fineract (Phase 3). This solution implements all three.

## 2. Actors

| Actor | Role | System |
|:-|:-|:-|
| Real estate firm | Tokenises parcels, approves investor KYC, runs primary offerings and redemption windows, holds the land treasury | Platform API and web, `FIRM_KEY` |
| Investor | Registers, passes KYC, buys and sells land units, buys and sells stablecoin | Platform web, custodial wallet |
| Stablecoin Issuer | Mints against fiat, burns on redemption, freezes, wipes, pauses, keeps the reserve | Issuer API and console, `ISSUER_KEY` |
| Core bank (Apache Fineract) | Holds investor fiat accounts and the issuer reserve account, executes transfers | Fineract REST API |
| Platform operator | Registers verified identities on chain, funds investor gas | `PLATFORM_KEY` |

## 3. Components

```mermaid
flowchart LR
  subgraph Browser
    PW[Platform web]
    IW[Issuer console]
  end
  subgraph Firm side
    PA[Platform API]
    PDB[(rwa_platform)]
  end
  subgraph Issuer side
    IA[Issuer API]
    IDB[(stablecoin_issuer)]
  end
  subgraph Ethereum
    IR[IdentityRegistry]
    LT[LandToken ERC1155]
    SC[Stablecoin ERC20]
    MK[LandMarketplace]
  end
  FN[Apache Fineract]
  PW ==> PA
  IW ==> IA
  PA ==> PDB
  IA ==> IDB
  PA ==> IA
  PA ==> IR
  PA ==> LT
  PA ==> MK
  IA ==> SC
  PA ==> FN
  IA ==> FN
  MK ==> LT
  MK ==> SC
  LT ==> IR
  MK ==> IR
```

The firm and the issuer are separate businesses, so they run as separate services with separate databases and separate keys. The platform cannot mint stablecoin. It calls the issuer over a service API authenticated with an API key, and the issuer independently checks the chain (wallet frozen, burn receipt) before acting.

| Layer | Technology |
|:-|:-|
| Contracts | Solidity 0.8.24, OpenZeppelin 5, Hardhat |
| Backend | NestJS 11, ethers 6, MongoDB (or an in memory driver for tests) |
| Banking | Apache Fineract REST API (or a bundled Fineract compatible simulator) |
| Frontend | React 19 and Vite, served by each API on the same origin |

## 4. Contract design

| Contract | Standard | Key behaviour |
|:-|:-|:-|
| `IdentityRegistry` | AccessControl | `KYC_AGENT_ROLE` calls `verify(account, country)` and `revoke`. `isVerified` is read by the other contracts |
| `LandToken` | ERC1155, AccessControl, Pausable | `issueLandAsset` mints all units of a new parcel to the firm treasury and records parcel id, valuation, area and metadata. A parcel can only be tokenised once (`ParcelAlreadyTokenised`). `_update` rejects any transfer to or from an address that is not verified, so land can only ever sit with KYC passed holders |
| `Stablecoin` | ERC20, ERC2612 permit, AccessControl, Pausable | `mint(to, amount, ref)` by `MINTER_ROLE` with a reference that links the mint to the off chain purchase. `redeem(amount, ref)` burns the holder's own tokens. `freeze` and `unfreeze` by `COMPLIANCE_ROLE`; `_update` rejects transfers if the sender, the receiver or the caller is frozen. `wipeFrozenFunds` burns a frozen balance. `pause` halts all transfers. `attestReserve` publishes the fiat reserve, and `mint` cannot exceed it when enforcement is on. 6 decimals |
| `LandMarketplace` | ERC1155Holder, AccessControl, ReentrancyGuard, Pausable | Offerings (firm sells from treasury), listings (investor sells), redemption windows (firm buys back). Units are escrowed in the marketplace when an offering or listing is created; the stablecoin budget is escrowed when a redemption window opens. A purchase pulls stablecoin with `transferFrom` and releases units in the same transaction. The `WithPermit` functions also take the payment approval as a signature. `pricePerUnit == 0` skips the payment leg, which is how Phase 1 free trading works on the same code path. A listing stops selling if its seller loses KYC, and `recoverListing` lets the firm move those units to the treasury |

Design decisions:

* **ERC1155 for land.** One contract holds every parcel as a separate token id with fungible units, which keeps approvals, indexing and the cap table simple.
* **Compliance in `_update`.** Placing the KYC check (land) and freeze check (stablecoin) in the single internal transfer hook covers every transfer path, including `safeBatchTransferFrom` and marketplace settlement. Nothing can route around it.
* **Atomic DvP.** Both legs run in one transaction inside `nonReentrant`. If the buyer is frozen, has no allowance or the token is paused, the stablecoin leg reverts and the land leg is undone with it.
* **Custom errors** (`AccountIsFrozen`, `NotVerified`, `InsufficientUnits` and others) are decoded by the backend into readable HTTP 400 messages.
* **Roles, not owner.** Each power is a separate role: `ISSUER_ROLE` and `OPERATOR_ROLE` (firm), `MINTER_ROLE`, `COMPLIANCE_ROLE`, `PAUSER_ROLE`, `ATTESTOR_ROLE` (issuer), `KYC_AGENT_ROLE` (platform).

### Proof of reserve

A regulated stablecoin must show that every token is backed. The contract makes that claim public and can enforce it:

| Function | Caller | Effect |
|:-|:-|:-|
| `attestReserve(amount, reportHash)` | `ATTESTOR_ROLE` | Stores the fiat reserve in token units, the hash of the reserve report and the block time, and emits `ReserveAttested` |
| `setReserveEnforcement(enforced)` | `DEFAULT_ADMIN_ROLE` | Turns the limit on or off, and emits `ReserveEnforcementChanged` |
| `mint` | `MINTER_ROLE` | Reverts with `ReserveExceeded(requestedSupply, availableReserve)` when enforcement is on and the new supply would pass the attested reserve |
| `reserveStatus()` | Anyone | Returns supply, reserve, attestation time, enforcement flag and coverage in basis points |

Enforcement is off by default, because Phase 2 asks for free issuance and those tokens have no fiat behind them. `RESERVE_ENFORCED=true` deploys the token with the limit already on. If the reserve falls below the supply, only new minting stops: holders can still transfer and redeem. Coverage is reported as 100% when no tokens exist. Section 5 describes how the issuer service keeps the attestation current.

### One transaction DvP with EIP-2612

With a plain ERC20 the buyer sends two transactions: `approve`, then the purchase. If the second one fails, an open allowance stays behind. `Stablecoin` supports EIP-2612, so the buyer signs a typed message instead, and the marketplace uses that signature in the purchase itself. `buyPrimaryWithPermit`, `buyListingWithPermit` and `openRedemptionWithPermit` run the same internal code as the original functions.

```mermaid
sequenceDiagram
  participant W as Buyer wallet
  participant P as Platform API
  participant M as LandMarketplace
  participant C as Stablecoin
  participant L as LandToken
  P->>C: read nonces(buyer)
  P->>W: Permit(owner, spender, value, nonce, deadline)
  W->>P: EIP-712 signature (v, r, s), no gas
  P->>M: buyPrimaryWithPermit(offering, 20, deadline, v, r, s)
  M->>C: permit(buyer, marketplace, 20000, deadline, v, r, s)
  M->>C: transferFrom(buyer, treasury, 20000)
  M->>L: safeTransferFrom(marketplace, buyer, 20 units)
  Note over M,L: one transaction, every step or none
```

* **Exact amount.** The marketplace calculates the cost and asks for a permit of exactly that value. A signature for another amount, another wallet, another chain or a used nonce gives no allowance, and the trade reverts.
* **Front running.** Anyone who sees the signature can submit it to the token first, which uses up the nonce. The marketplace calls `permit` inside `try/catch`, so the trade continues with the allowance that the early permit created. The transfer still fails if there is no allowance.
* **Short lifetime.** The deadline is 20 minutes after the latest block. The signature is made inside the wallet's transaction queue, so two simultaneous purchases never share a nonce.
* **Fallback.** `USE_PERMIT=false` brings back the separate approval, for a settlement token without EIP-2612. Receipts show the path in `settlementMode`: `PERMIT_DVP` or `APPROVE_DVP`.

Gas for the same trade on both paths. A wallet's first permit costs more because it writes a new nonce:

| Trade | Approve and trade | Permit | Saving |
|:-|:-|:-|:-|
| `buyPrimary`, first purchase | 185,700 | 172,938 | 7% |
| `buyPrimary`, repeat purchase | 151,500 | 121,638 | 20% |
| `buyListing`, first purchase | 167,819 | 155,188 | 8% |
| `buyListing`, repeat purchase | 150,719 | 120,988 | 20% |

## 5. Off chain design

### Modules

| Service | Module | Responsibility |
|:-|:-|:-|
| Platform | users, investors | Registration, login (bcrypt, JWT), KYC approval |
| Platform | custody | Derives each investor's wallet from the HD mnemonic, tops up gas |
| Platform | assets | Tokenisation, metadata, cap table from indexed events |
| Platform | market | Offerings, listings, redemption windows, permit signing and settlement |
| Platform | portfolio, banking | Balances, stablecoin buy and sell through the issuer, Fineract deposits and statements |
| Platform | activity | Event feed filtered per wallet, firm overview volumes |
| Issuer | customers | Links a wallet to a Fineract client and savings account |
| Issuer | purchases, redemptions | Mint and burn sagas |
| Issuer | compliance, token | Freeze, unfreeze, wipe, pause with an audit log |
| Issuer | reserve, overview | Reserve account, supply, collateral ratio |
| Issuer | reserve attestation | Publishes the Fineract balance on chain, reconciles it with the supply, switches enforcement |
| Shared libs | database, blockchain, fineract, auth | Repository pattern, chain service, Fineract client, guards |

### Collections

| Database | Collection | Notes |
|:-|:-|:-|
| `rwa_platform` | `users` | Unique `username`; holds role, KYC status, wallet index, bank account ids |
| | `land_assets` | Unique `parcelId`; off chain metadata served from `/api/assets/metadata/:parcelId` |
| | `chain_events`, `indexer_state` | Indexed contract events and the last processed block |
| `stablecoin_issuer` | `customers` | Unique `walletAddress` and `externalRef` |
| | `purchases` | Status `PENDING`, `FIAT_RECEIVED`, `COMPLETED`, `FAILED`, `REVERSED` |
| | `redemptions` | Unique `burnTxHash`; status `BURN_VERIFIED`, `COMPLETED`, `PAID`, `PAYOUT_FAILED` |
| | `compliance_actions` | Audit log of freeze, unfreeze, wipe, pause and reserve enforcement changes |
| | `reserve_attestations` | The full reserve report, its hash and the attestation transaction |
| | `reconciliations` | Supply, attested reserve, bank balance, difference and status |

### Event indexer

Each service polls its contracts for logs and upserts them keyed by `txHash:logIndex`, so restarts and overlapping block ranges never duplicate events. Cap tables, the activity feed and trade volumes are computed from these events, which means every figure on screen can be rebuilt from the chain.

### Custody and transaction sending

Investor wallets are derived at `INVESTOR_KEY_OFFSET + n` from one mnemonic, so no private key is stored in the database. All transactions for one sender go through a keyed queue, which serialises nonces per wallet while different wallets send in parallel. Reverts are decoded from the contract ABIs into readable errors.

### Idempotency and compensation

* **KYC approval** checks `isVerified` first, so approving twice is harmless.
* **Purchase saga.** Record `PENDING`, move fiat in Fineract (`FIAT_RECEIVED`), mint (`COMPLETED`). If the mint fails after the fiat moved, the issuer transfers the money back and marks the purchase `REVERSED`. The mint `ref` is derived from the purchase id, so any mint can be traced to its fiat leg.
* **Redemption.** The investor burns first. The issuer reads the receipt, checks the `Redeemed` event, the holder and the amount, then pays out. `burnTxHash` is unique, so replaying the same burn returns the existing record instead of paying twice. Hashes are stored in lower case, so changing the letter case does not create a new record. A failed payout is kept as `PAYOUT_FAILED` and can be retried; a retry claims the record in one atomic update, so two concurrent retries pay once.
* **Exact approvals.** For each DvP trade the investor wallet signs a permit, or sends an approval when permits are off, for exactly `units * price`, never an unlimited allowance.

### Reserve attestation and reconciliation

The issuer reads its reserve account in Fineract, builds a report (account number, Fineract account id, balance, currency, reason, timestamp), hashes the canonical JSON (sorted keys, no spaces) with keccak256 and publishes the amount and the hash with `attestReserve`. The full report is stored off chain, so anyone who receives it can hash it and compare it with the chain.

| Trigger | Reason |
|:-|:-|
| Service startup | The chain holds a current figure as soon as the bank is reachable |
| After the fiat leg of a bank purchase, before the mint | An enforced mint finds the new reserve already attested |
| After a refund or a redemption payout | The chain never keeps a reserve that has left the bank |
| Every `RESERVE_ATTESTATION_INTERVAL_MS` | Catches changes made directly in the bank |
| `POST /api/reserve/attest` | Manual attestation with a reason |

Reading the balance and sending the transaction run one at a time, so an older balance is never published after a newer one. A failed attestation is logged and does not stop the order: without enforcement the mint goes ahead, and with enforcement the contract rejects the mint and the purchase is refunded.

Before each scheduled attestation the service compares the supply with the live bank balance and stores the result as `BALANCED`, `UNDER_COLLATERALISED` or `OVER_COLLATERALISED`, together with the gap between the attested and the real balance. It only records and never corrects anything. If an order settles during the comparison, the figures are read again. The demo reports `UNDER_COLLATERALISED` after Phase 2, which is correct, because freely issued tokens have no fiat behind them.

With `ALLOW_FREE_ISSUANCE=false` the service turns enforcement on at startup. Every change of enforcement is written to the compliance log.

## 6. Use case flows

### 6.1 Investor onboarding and KYC

```mermaid
sequenceDiagram
  participant I as Investor
  participant P as Platform API
  participant F as Fineract
  participant R as IdentityRegistry
  participant S as Issuer API
  I->>P: register(username, country)
  P->>P: derive custodial wallet
  P->>F: create client and savings account
  P->>I: PENDING, wallet, bank account
  Note over P: firm admin reviews
  P->>R: verify(wallet, country)
  P->>I: gas top up
  P->>S: create customer(wallet, bank account)
  P->>I: VERIFIED
```

### 6.2 Tokenisation

```mermaid
sequenceDiagram
  participant A as Firm admin
  participant P as Platform API
  participant L as LandToken
  A->>P: POST /assets (parcel, valuation, units)
  P->>L: issueLandAsset(parcelId, units, uri)
  L->>L: mint all units to firm treasury
  L->>P: LandAssetIssued(tokenId)
  P->>P: store metadata, index event
  P->>A: tokenId, txHash
```

### 6.3 Phase 1: free primary and secondary

```mermaid
sequenceDiagram
  participant A as Firm
  participant M as LandMarketplace
  participant X as Investor A
  participant Y as Investor B
  A->>M: createOffering(tokenId, 100, price 0)
  M->>M: escrow 100 units
  X->>M: buyPrimary(offering, 40)
  M->>X: 40 units (FREE_TRANSFER)
  X->>M: createListing(tokenId, 15, price 0)
  Y->>M: buyListing(listing, 5)
  M->>Y: 5 units (FREE_TRANSFER)
```

### 6.4 Free stablecoin issuance (Phase 2 wallet loading)

```mermaid
sequenceDiagram
  participant X as Investor
  participant P as Platform API
  participant S as Issuer API
  participant C as Stablecoin
  X->>P: buy 50000 USDX, method FREE
  P->>S: POST /purchases (x-api-key)
  S->>C: isFrozen(wallet)
  S->>C: mint(wallet, amount, ref)
  S->>P: COMPLETED, mintTxHash
  P->>X: receipt
```

### 6.5 Primary DvP

```mermaid
sequenceDiagram
  participant X as Investor
  participant P as Platform API
  participant C as Stablecoin
  participant M as LandMarketplace
  participant T as Firm treasury
  X->>P: buy 20 units at 1000
  P->>C: balance check (friendly error)
  P->>P: sign permit for 20000 with the investor wallet
  P->>M: buyPrimaryWithPermit(offering, 20, signature)
  M->>C: permit(investor, marketplace, 20000)
  M->>C: transferFrom(investor, treasury, 20000)
  C->>T: 20000 USDX
  M->>X: 20 land units
  Note over M: one transaction, both legs or neither
  P->>X: DVP receipt
```

### 6.6 Secondary DvP

```mermaid
sequenceDiagram
  participant S as Seller
  participant B as Buyer
  participant P as Platform API
  participant C as Stablecoin
  participant M as LandMarketplace
  S->>P: list 10 units at 1100
  P->>M: createListing (units escrowed)
  B->>P: buy 6 units
  P->>P: sign permit for 6600 with the buyer wallet
  P->>M: buyListingWithPermit(listing, 6, signature)
  M->>C: permit(buyer, marketplace, 6600)
  M->>C: transferFrom(buyer, seller, 6600)
  M->>B: 6 land units
  P->>B: DVP receipt
```

### 6.7 DvP redemption window

```mermaid
sequenceDiagram
  participant A as Firm
  participant M as LandMarketplace
  participant C as Stablecoin
  participant X as Investor
  A->>M: openRedemptionWithPermit(tokenId, 1050, 10, signature)
  M->>C: permit(firm, marketplace, 10500)
  M->>C: escrow 10500 USDX
  X->>M: redeem(window, 4)
  M->>A: 4 land units to treasury
  M->>X: 4200 USDX
  A->>M: closeRedemption (unused budget returned)
```

### 6.8 Freeze blocks a trade

```mermaid
sequenceDiagram
  participant O as Compliance officer
  participant S as Issuer API
  participant C as Stablecoin
  participant B as Buyer
  participant M as LandMarketplace
  O->>S: freeze(wallet, reason)
  S->>C: freeze(wallet)
  S->>S: audit log
  B->>M: buyListing(listing, 1)
  M->>C: transferFrom(buyer, seller, price)
  C->>M: revert AccountIsFrozen
  M->>B: whole trade reverted, no units move
```

### 6.9 Cash deposit

```mermaid
sequenceDiagram
  participant X as Investor
  participant P as Platform API
  participant F as Fineract
  X->>P: POST /bank/deposit 100000
  P->>F: savingsaccounts/{id}/transactions?command=deposit
  F->>P: transaction id
  P->>X: new balance
```

### 6.10 Buy stablecoin with fiat

```mermaid
sequenceDiagram
  participant X as Investor
  participant P as Platform API
  participant S as Issuer API
  participant F as Fineract
  participant C as Stablecoin
  X->>P: buy 25000 USDX, method BANK
  P->>S: POST /purchases
  S->>S: record PENDING
  S->>F: accounttransfers investor to reserve
  F->>S: transfer id (FIAT_RECEIVED)
  S->>F: read reserve balance
  S->>C: attestReserve(balance, reportHash)
  S->>C: mint(wallet, 25000, ref)
  S->>P: COMPLETED
  Note over S,F: if mint fails, reserve refunds investor (REVERSED)
  P->>X: receipt
```

### 6.11 Sell stablecoin for fiat

```mermaid
sequenceDiagram
  participant X as Investor
  participant P as Platform API
  participant C as Stablecoin
  participant S as Issuer API
  participant F as Fineract
  X->>P: sell 5000 USDX, method BANK
  P->>C: redeem(5000, ref) from investor wallet
  C->>P: burn txHash
  P->>S: POST /redemptions(txHash)
  S->>C: read receipt, verify Redeemed event
  S->>S: record BURN_VERIFIED (unique txHash)
  S->>F: accounttransfers reserve to investor
  S->>F: read reserve balance
  S->>C: attestReserve(balance, reportHash)
  S->>P: PAID, payout transfer id
  P->>X: receipt
```

## 7. Phase mapping

| Phase | Requirement | Implementation | Evidence |
|:-|:-|:-|:-|
| 1 | Tokenise land | `LandToken.issueLandAsset` | simulation step 6 |
| 1 | Free primary | Offering with price 0 | step 8 |
| 1 | Free secondary | Listing with price 0 | step 9 |
| 2 | Stablecoin issue and purchase | `Stablecoin.mint`, issuer purchases | step 11 |
| 2 | Free wallet loading | `method: FREE` | step 11 |
| 2 | DvP primary | `buyPrimaryWithPermit`, one transaction | step 13 |
| 2 | DvP secondary | `buyListingWithPermit`, one transaction | step 15 |
| 2 | DvP redemption | Redemption windows | steps 16 and 17 |
| 2 | Freeze | `freeze`, `_update` check | steps 18 and 19 |
| 2 | Redeem stablecoin | `Stablecoin.redeem` | step 20 |
| 3 | Fiat buy | Fineract transfer then mint | step 22 |
| 3 | Proof of reserve | Attestation before the mint, enforced limit on chain | steps 23, 27 and 28 |
| 3 | Fiat sell | Burn then Fineract payout | step 24 |
| 3 | Reserve integrity | Rejected fiat, replay protection, reserve equals bank backed supply | steps 25, 26 and 29 |

## 8. Security and production roadmap

| Area | Today (demo) | Production |
|:-|:-|:-|
| Custody | Server derives investor keys from one mnemonic | KMS or MPC custody per investor (for example AWS KMS, Fireblocks), or self custody with smart accounts |
| Gas | Platform tops up investor ETH | ERC 4337 paymaster or meta transactions so investors never hold ETH |
| Admin keys | Single key per role | Multisig (Safe) for admin, minter and compliance roles, with timelocks on role changes |
| Contracts | Tested, not audited | External audit, fuzzing and invariant tests, upgrade policy |
| Network | Local Hardhat chain | Public testnet, then mainnet or a permissioned L2 |
| Secrets | `.env` with dev values | Secret manager, rotated JWT secrets and service keys, mTLS between services |
| KYC | Manual approval | KYC provider integration, periodic re screening, revocation on chain |
| Banking | Fineract demo tenant | Real core banking, reserve attestation by an independent auditor, alerts on a failed reconciliation |

Controls already in place: role separation between firm, issuer and platform keys; KYC enforced in the token transfer hook; freeze and pause at the stablecoin level; exact approvals; reentrancy guards; replay protection on redemptions; compensation on failed mints; bcrypt passwords; JWT roles with a separate service API key; input validation on every endpoint.

## 9. Testing evidence

**Contract tests** (`npm test`): 80 passing. They cover KYC gating, duplicate parcels, free and paid primary trades, secondary trades, redemption windows, freeze and wipe, pause, role checks, revoked sellers, reentrancy, proof of reserve and permit settlement, including expired, foreign, replayed and front run signatures.

**Contract coverage** (`npm run coverage`): 100% of statements, branches, functions and lines in all four contracts.

**Backend tests** (`npm run test:backend`): 125 passing, with 99% line coverage of the money conversion, in memory database, purchase, redemption, reserve attestation, permit signing, access control and transaction queue code.

**Static analysis**: Slither reports 0 findings. Every earlier finding and its fix is listed in [SECURITY.md](SECURITY.md).

**Gas** (`npm run gas`, optimizer 200 runs, `viaIR`). The range covers free and paid trades and first time storage writes:

| Contract | Deployment gas |
|:-|:-|
| `IdentityRegistry` | 492,246 |
| `LandToken` | 2,164,427 |
| `Stablecoin` | 1,915,520 |
| `LandMarketplace` | 2,259,310 |

| Action | Minimum | Maximum | Average |
|:-|:-|:-|:-|
| Issue a land asset | 261,055 | 333,653 | 309,454 |
| `buyPrimary` | 111,743 | 156,785 | 145,342 |
| `buyPrimaryWithPermit` | 107,783 | 172,938 | 160,399 |
| `buyListing` | 88,225 | 121,804 | 105,399 |
| `buyListingWithPermit` | 148,517 | 148,517 | 148,517 |
| Redeem land units | 96,947 | 129,182 | 113,065 |
| Mint stablecoin | 56,615 | 110,062 | 90,489 |
| Attest the reserve | 38,919 | 93,019 | 76,966 |
| Freeze an account | 47,722 | 47,734 | 47,725 |

**End to end simulation** (`npm run simulate`): 29 steps. The Docker run below was recorded before the three proof of reserve steps were added:

| Mode | Database | Banking | Result |
|:-|:-|:-|:-|
| Without Docker | in memory | Fineract simulator | 29/29 |
| Docker | MongoDB 7 | Apache Fineract (PostgreSQL 16) | 26/26 |

Ledger state in Apache Fineract after one simulation run:

| Account | Balance (USD) |
|:-|:-|
| Stablecoin Issuer Reserve | 20,000 |
| Alice Sharma | 80,000 |
| Bob Miller | 0 |

| Transfer | From | To | Amount | Description |
|:-|:-|:-|:-|:-|
| 1 | Alice | Reserve | 25,000 | Purchase of 25000 USDX |
| 2 | Reserve | Alice | 5,000 | Redemption of 5000.0 USDX |

The reserve (20,000 USD) equals the bank funded USDX still in circulation (25,000 bought minus 5,000 sold), which the issuer overview reports as its collateral backing.
