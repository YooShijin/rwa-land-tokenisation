import { fmt } from "./lib.jsx";

const coin = (raw, symbol) => fmt.money(fmt.units(raw), symbol);

export function describeEvent(event, context = {}) {
  const { names = {}, people = {}, symbol = "USDX" } = context;
  const a = event.args;
  const who = (address) => people[String(address).toLowerCase()] ?? fmt.short(String(address));
  const asset = (id) => names[Number(id)] ?? `Asset #${id}`;
  switch (event.event) {
    case "LandAssetIssued":
      return { title: "Land tokenised", text: `${asset(a.tokenId)} (${a.parcelId}) split into ${fmt.int(a.totalUnits)} units`, tone: "accent" };
    case "OfferingCreated":
      return { title: "Primary offering", text: `${fmt.int(a.units)} units of ${asset(a.tokenId)} at ${coin(a.pricePerUnit, symbol)}`, tone: "accent" };
    case "OfferingClosed":
      return { title: "Offering closed", text: `Offering #${a.offeringId}, ${fmt.int(a.unitsReturned)} units back to treasury` };
    case "PrimaryTrade":
      return { title: "Primary purchase", text: `${who(a.buyer)} bought ${fmt.int(a.units)} units of ${asset(a.tokenId)} for ${coin(a.totalPaid, symbol)}`, tone: "ok" };
    case "ListingCreated":
      return { title: "Secondary listing", text: `${who(a.seller)} listed ${fmt.int(a.units)} units of ${asset(a.tokenId)} at ${coin(a.pricePerUnit, symbol)}` };
    case "ListingCancelled":
      return { title: "Listing cancelled", text: `Listing #${a.listingId}, ${fmt.int(a.unitsReturned)} units returned` };
    case "ListingRecovered":
      return { title: "Listing recovered", text: `${fmt.int(a.units)} units of ${asset(a.tokenId)} from ${who(a.seller)} moved to treasury after KYC was revoked`, tone: "danger" };
    case "SecondaryTrade":
      return { title: "Secondary trade", text: `${who(a.buyer)} bought ${fmt.int(a.units)} units of ${asset(a.tokenId)} from ${who(a.seller)} for ${coin(a.totalPaid, symbol)}`, tone: "ok" };
    case "RedemptionOpened":
      return { title: "Redemption window", text: `Buy back up to ${fmt.int(a.maxUnits)} units of ${asset(a.tokenId)} at ${coin(a.pricePerUnit, symbol)}`, tone: "accent" };
    case "RedemptionClosed":
      return { title: "Redemption closed", text: `Window #${a.windowId}, ${coin(a.fundsReturned, symbol)} returned` };
    case "AssetRedeemed":
      return { title: "Asset redeemed", text: `${who(a.holder)} redeemed ${fmt.int(a.units)} units of ${asset(a.tokenId)} for ${coin(a.totalPaid, symbol)}`, tone: "ok" };
    case "Minted":
      return { title: "Stablecoin minted", text: `${coin(a.amount, symbol)} to ${who(a.to)}`, tone: "accent" };
    case "Redeemed":
      return { title: "Stablecoin redeemed", text: `${who(a.holder)} burned ${coin(a.amount, symbol)}` };
    case "AccountFrozen":
      return { title: "Account frozen", text: who(a.account), tone: "danger" };
    case "AccountUnfrozen":
      return { title: "Account unfrozen", text: who(a.account), tone: "ok" };
    case "FrozenFundsWiped":
      return { title: "Frozen funds wiped", text: `${coin(a.amount, symbol)} from ${who(a.account)}`, tone: "danger" };
    case "ReserveAttested":
      return { title: "Reserve attested", text: `Bank reserve covers up to ${coin(a.amount, symbol)}, report ${fmt.short(a.reportHash)}`, tone: "accent" };
    case "ReserveEnforcementChanged":
      return a.enforced
        ? { title: "Reserve limit on", text: "New mints cannot exceed the attested reserve", tone: "ok" }
        : { title: "Reserve limit off", text: "New mints are not limited by the attested reserve", tone: "warn" };
    case "Paused":
      return { title: "Paused", text: `by ${who(a.account)}`, tone: "danger" };
    case "Unpaused":
      return { title: "Unpaused", text: `by ${who(a.account)}`, tone: "ok" };
    case "IdentityVerified":
      return { title: "KYC verified", text: who(a.account), tone: "ok" };
    case "IdentityRevoked":
      return { title: "KYC revoked", text: who(a.account), tone: "danger" };
    case "Transfer":
      return { title: "Token transfer", text: `${coin(a.value, symbol)} ${who(a.from)} to ${who(a.to)}` };
    case "TransferSingle":
      return { title: "Land unit transfer", text: `${fmt.int(a.value)} units of ${asset(a.id)} ${who(a.from)} to ${who(a.to)}` };
    case "Approval":
      return { title: "Spend approval", text: `${who(a.owner)} approved ${coin(a.value, symbol)}` };
    case "ApprovalForAll":
      return { title: "Operator approval", text: `${who(a.account)} approved marketplace escrow` };
    default:
      return { title: event.event, text: event.contract };
  }
}
