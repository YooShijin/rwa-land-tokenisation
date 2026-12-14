# RWA Land Tokenisation

[![CI](https://github.com/YooShijin/rwa-land-tokenisation/actions/workflows/ci.yml/badge.svg)](https://github.com/YooShijin/rwa-land-tokenisation/actions/workflows/ci.yml)

Real world asset tokenisation on Ethereum. A real estate firm tokenises land parcels into fractional units that investors buy from the firm (primary market) and from each other (secondary market). Payment uses a regulated stablecoin (USDX) that investors buy from a separate Stablecoin Issuer with fiat held in Apache Fineract. Every paid trade and every redemption settles delivery versus payment (DvP) in a single transaction.

| Phase | What works |
|:-|:-|
| 1 | Land issuance, free primary allocation and free secondary trading |
| 2 | Stablecoin issue, purchase, redeem, freeze, wipe and pause; free wallet loading; DvP primary, DvP secondary and DvP redemption windows |
| 3 | Fiat buy and sell of the stablecoin through Apache Fineract savings accounts, with a reconciled issuer reserve |

The design report is in [docs/REPORT.md](docs/REPORT.md) ([PDF](docs/REPORT.pdf)). Static analysis results and known risks are in [docs/SECURITY.md](docs/SECURITY.md).

**Demo video:** [watch on Google Drive](https://drive.google.com/drive/folders/1bGYDsAfr6RuL1ZivExE-RHYgk6Y6y7zD) (also included as `rwa-land-token-demo-final.mp4` in the submission zip)

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    PW[Platform web :4000]
    IW[Issuer console :4100]
  end
  subgraph Firm
    PA[Platform API NestJS]
    PDB[(Mongo rwa_platform)]
  end
  subgraph Issuer
    IA[Issuer API NestJS]
    IDB[(Mongo stablecoin_issuer)]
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
```

Two independent backends model two independent businesses. The platform (the land firm) never mints stablecoin; it asks the issuer over an authenticated service API, and the issuer verifies every claim on chain before acting.

## Repository layout

| Path | Contents |
|:-|:-|
| `contracts/` | Hardhat project: IdentityRegistry, LandToken, Stablecoin, LandMarketplace, deploy scripts, tests |
| `backend/src/libs/` | Shared NestJS libraries: config, database (Mongo and in memory), blockchain (wallets, tx queue, event indexer), Fineract client, auth |
| `backend/src/platform/` | Land platform API: users and KYC, custody, assets, market, portfolio, banking, activity |
| `backend/src/issuer/` | Stablecoin issuer API: customers, purchases, redemptions, compliance, reserve, treasury |
| `apps/platform-web/` | React UI for the firm and investors |
| `apps/issuer-web/` | React treasury and compliance console for the issuer |
| `apps/shared/` | UI helpers and styles shared by both apps |
| `tools/fineract-sim/` | Fineract compatible REST simulator for running without Docker |
| `infra/` | Docker Compose for MongoDB, PostgreSQL and Apache Fineract |
| `scripts/` | `stack.js` (start everything), `simulate.js` (end to end check), `load-cash.js`, `ledger.js` |
| `docs/` | Design report and security review |

## Prerequisites

* Node.js 20.19 or newer (22 recommended, see `.nvmrc`)
* For the full setup: Docker with Compose and about 5 GB of free disk space

## Quick start with Docker (real MongoDB and Apache Fineract)

```bash
npm install
npm run compile
npm run build
npm run infra:up
cp .env.example .env
```

Wait until Fineract reports `{"status":"UP"}` (first boot runs database migrations and takes a few minutes):

```bash
curl -k https://localhost:8443/fineract-provider/actuator/health
```

Then start the stack and run the simulation in a second terminal:

```bash
npm run stack
npm run simulate
```

`npm run stack` starts a Hardhat node, deploys the contracts, then starts the issuer and the platform. Stop it with Ctrl+C and stop the containers with `npm run infra:down`.

Each `npm run stack` starts a fresh local chain while MongoDB and Fineract keep their data. For a completely clean slate, reset the containers and their volumes:

```bash
docker compose -f infra/docker-compose.yml down -v
npm run infra:up
```

## Quick start without Docker

The platform runs fully in memory with the bundled Fineract simulator:

```bash
npm install
npm run compile
npm run build
DB_DRIVER=memory FINERACT_MODE=sim npm run stack
npm run simulate
```

The simulator also has a live ledger view at http://localhost:8090/console.

## Open the apps

| App | URL | Login |
|:-|:-|:-|
| Land platform (firm) | http://localhost:4000 | `firm.admin` / `firm123` |
| Land platform (investor) | http://localhost:4000 | register with "Open investor account", then approve KYC as the firm |
| Stablecoin issuer console | http://localhost:4100 | `issuer.admin` / `issuer123` |
| API docs | http://localhost:4000/api/docs and http://localhost:4100/api/docs | |

Load cash into an investor's Fineract account for a demo:

```bash
npm run load-cash <username> <password> <amount>
```

Print the Fineract accounts and transfers (works with real Fineract and the simulator):

```bash
npm run ledger
```

## Tests and simulation

| Command | What it proves |
|:-|:-|
| `npm test` | 80 contract tests: KYC gating, issuance, free and paid trades, redemption windows, freeze, wipe, pause, roles, revoked sellers, reentrancy, proof of reserve, one transaction DvP with permit signatures |
| `npm run coverage` | Contract coverage, currently 100% of statements, branches, functions and lines |
| `npm run gas` | Runs the contract tests and writes `contracts/gas-report.txt` |
| `npm run test:backend` | 125 backend unit tests: money conversion, database driver, purchase and redemption sagas, reserve attestation and reconciliation, permit signing and payment paths, access control, transaction queue |
| `npm run test:all` | Contract and backend tests together |
| `npm run simulate` | 29 end to end API steps over all three phases against the running stack, with balance assertions on chain and in Fineract |

## Environment variables

Copy `.env.example` to `.env`. Every value has a local development default.

| Variable | Default | Purpose |
|:-|:-|:-|
| `RPC_URL` | `http://127.0.0.1:8545` | Ethereum JSON RPC endpoint |
| `MNEMONIC` | Hardhat test mnemonic | HD wallet seed for all custodial keys |
| `PLATFORM_KEY_INDEX` | `0` | Platform operator key (KYC agent, gas funding) |
| `FIRM_KEY_INDEX` | `1` | Firm key (land issuer, marketplace operator, treasury) |
| `ISSUER_KEY_INDEX` | `2` | Stablecoin issuer key (minter, compliance, pauser) |
| `INVESTOR_KEY_OFFSET` | `100` | First HD index used for investor wallets |
| `DB_DRIVER` | `mongo` | `mongo` or `memory` |
| `MONGO_URI` | `mongodb://127.0.0.1:27017` | MongoDB connection string |
| `PLATFORM_DB_NAME` / `ISSUER_DB_NAME` | `rwa_platform` / `stablecoin_issuer` | One database per service |
| `FINERACT_MODE` | `real` | `real` for Apache Fineract, `sim` for the bundled simulator |
| `FINERACT_URL` | `https://localhost:8443/fineract-provider/api/v1` | Fineract REST base URL |
| `FINERACT_TENANT` | `default` | Fineract tenant header |
| `FINERACT_USERNAME` / `FINERACT_PASSWORD` | `mifos` / `password` | Fineract basic auth |
| `FINERACT_TIMEZONE` | `Asia/Kolkata` | Business date timezone for Fineract transactions |
| `FINERACT_ALLOW_SELF_SIGNED` | `true` | Accept the self signed TLS certificate of the Fineract container |
| `FIAT_CURRENCY` | `USD` | Currency of the savings accounts |
| `PLATFORM_PORT` / `ISSUER_PORT` | `4000` / `4100` | HTTP ports |
| `ISSUER_API_URL` | `http://localhost:4100/api` | Where the platform reaches the issuer |
| `PLATFORM_JWT_SECRET` / `ISSUER_JWT_SECRET` | dev values | JWT signing secrets |
| `ISSUER_SERVICE_API_KEY` | dev value | Shared key for platform to issuer calls (`x-api-key`) |
| `FIRM_ADMIN_USERNAME` / `FIRM_ADMIN_PASSWORD` | `firm.admin` / `firm123` | Seeded firm administrator |
| `ISSUER_ADMIN_USERNAME` / `ISSUER_ADMIN_PASSWORD` | `issuer.admin` / `issuer123` | Seeded issuer officer |
| `FIRM_NAME` | `Horizon Land & Realty` | Display name |
| `USE_PERMIT` | `true` | Pays for trades with an EIP-2612 signature, so payment and delivery need one transaction. `false` sends a separate approval first |
| `ALLOW_FREE_ISSUANCE` | `true` | Enables Phase 2 free wallet loading. When `false`, the issuer also turns reserve enforcement on at startup |
| `RESERVE_ENFORCED` | `false` | Deploys the stablecoin with reserve enforcement on, so no mint can exceed the attested reserve |
| `RESERVE_ATTESTATION_INTERVAL_MS` | `60000` | How often the issuer reconciles and attests the reserve. `0` turns the timer off |
| `MAX_PURCHASE_AMOUNT` | `1000000` | Per request stablecoin purchase limit |
| `STABLECOIN_NAME` / `STABLECOIN_SYMBOL` / `STABLECOIN_DECIMALS` | `Digital US Dollar` / `USDX` / `6` | Stablecoin metadata |

All passwords, secrets and the mnemonic in `.env.example` and `infra/docker-compose.yml` are public local development values. Replace every one of them in any shared or hosted environment.

## Phase mapping

| Challenge requirement | Where |
|:-|:-|
| Tokenise land | `LandToken.issueLandAsset`, `POST /api/assets` |
| Phase 1 free primary and secondary | Offerings and listings with price 0, `settlement: FREE_TRANSFER` |
| Stablecoin issue, purchase, redeem | `Stablecoin.mint` and `redeem`, issuer `POST /api/purchases` and `/api/redemptions` |
| Proof of reserve | `Stablecoin.attestReserve`, `setReserveEnforcement`, `reserveStatus`, issuer `/api/reserve/*` |
| Freeze and pause | `Stablecoin.freeze`, `wipeFrozenFunds`, `pause`, issuer `/api/compliance/*` |
| Free wallet loading | `POST /api/wallet/stablecoin/buy` with `method: FREE` |
| DvP primary and secondary | `LandMarketplace.buyPrimary` and `buyListing`, or `buyPrimaryWithPermit` and `buyListingWithPermit` in one transaction |
| DvP redemption | `LandMarketplace.openRedemption` or `openRedemptionWithPermit`, then `redeem` |
| Phase 3 fiat buy and sell | `method: BANK`, Fineract account transfers into and out of the issuer reserve |

## Known limitations

* Custody is server side: investor keys are derived from one HD mnemonic. Production needs KMS or MPC custody (see the report).
* The platform funds investor gas with ETH top ups; production would use a paymaster or meta transactions.
* Admin roles are single keys, not multisig, and the contracts are not audited.
* Runs on a local Hardhat chain only; there is no testnet deployment.
* KYC approval is a manual firm decision with no document verification provider.
* Fiat deposits into an investor's bank account are simulated with a Fineract cash deposit.
* `apache/fineract:latest` is a moving snapshot tag. Current images bundle only the PostgreSQL JDBC driver, which is why Fineract runs on PostgreSQL here.
