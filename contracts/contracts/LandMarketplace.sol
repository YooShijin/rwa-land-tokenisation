// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Permit.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {LandToken} from "./LandToken.sol";
import {IdentityRegistry} from "./IdentityRegistry.sol";

contract LandMarketplace is AccessControl, ReentrancyGuard, Pausable, ERC1155Holder {
    using SafeERC20 for IERC20;

    bytes32 public constant OPERATOR_ROLE = keccak256("OPERATOR_ROLE");

    struct Offering {
        uint256 tokenId;
        uint256 pricePerUnit;
        uint256 unitsAvailable;
        uint256 unitsSold;
        bool active;
    }

    struct Listing {
        address seller;
        uint256 tokenId;
        uint256 pricePerUnit;
        uint256 unitsAvailable;
        bool active;
    }

    struct RedemptionWindow {
        uint256 tokenId;
        uint256 pricePerUnit;
        uint256 unitsRemaining;
        uint256 unitsRedeemed;
        uint256 escrowedFunds;
        bool active;
    }

    struct PermitSignature {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    LandToken public immutable landToken;
    IERC20 public immutable settlementToken;
    IdentityRegistry public immutable identityRegistry;

    uint256 public offeringCount;
    uint256 public listingCount;
    uint256 public redemptionCount;

    mapping(uint256 => Offering) private _offerings;
    mapping(uint256 => Listing) private _listings;
    mapping(uint256 => RedemptionWindow) private _redemptions;

    event OfferingCreated(uint256 indexed offeringId, uint256 indexed tokenId, uint256 units, uint256 pricePerUnit);
    event OfferingClosed(uint256 indexed offeringId, uint256 unitsReturned);
    event PrimaryTrade(
        uint256 indexed offeringId,
        address indexed buyer,
        uint256 indexed tokenId,
        uint256 units,
        uint256 pricePerUnit,
        uint256 totalPaid
    );

    event ListingCreated(
        uint256 indexed listingId, address indexed seller, uint256 indexed tokenId, uint256 units, uint256 pricePerUnit
    );
    event ListingCancelled(uint256 indexed listingId, uint256 unitsReturned);
    event ListingRecovered(
        uint256 indexed listingId, address indexed seller, address indexed treasury, uint256 tokenId, uint256 units
    );
    event SecondaryTrade(
        uint256 indexed listingId,
        address indexed seller,
        address indexed buyer,
        uint256 tokenId,
        uint256 units,
        uint256 pricePerUnit,
        uint256 totalPaid
    );

    event RedemptionOpened(uint256 indexed windowId, uint256 indexed tokenId, uint256 pricePerUnit, uint256 maxUnits);
    event RedemptionClosed(uint256 indexed windowId, uint256 fundsReturned);
    event AssetRedeemed(
        uint256 indexed windowId, address indexed holder, uint256 indexed tokenId, uint256 units, uint256 totalPaid
    );

    error ZeroAddress();
    error ZeroAmount();
    error NotVerified(address account);
    error InactiveOffering(uint256 offeringId);
    error InactiveListing(uint256 listingId);
    error InactiveRedemption(uint256 windowId);
    error InsufficientUnits(uint256 requested, uint256 available);
    error NotSeller(address caller);
    error SelfTrade();
    error SellerStillVerified(address seller);

    constructor(LandToken landToken_, IERC20 settlementToken_, IdentityRegistry registry, address admin) {
        if (
            address(landToken_) == address(0) || address(settlementToken_) == address(0)
                || address(registry) == address(0) || admin == address(0)
        ) revert ZeroAddress();
        landToken = landToken_;
        settlementToken = settlementToken_;
        identityRegistry = registry;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(OPERATOR_ROLE, admin);
    }

    modifier onlyVerified() {
        if (!identityRegistry.isVerified(msg.sender)) revert NotVerified(msg.sender);
        _;
    }

    function createOffering(uint256 tokenId, uint256 units, uint256 pricePerUnit)
        external
        onlyRole(OPERATOR_ROLE)
        nonReentrant
        whenNotPaused
        returns (uint256 offeringId)
    {
        if (units == 0) revert ZeroAmount();
        offeringId = ++offeringCount;
        _offerings[offeringId] = Offering(tokenId, pricePerUnit, units, 0, true);
        landToken.safeTransferFrom(landToken.treasury(), address(this), tokenId, units, "");
        emit OfferingCreated(offeringId, tokenId, units, pricePerUnit);
    }

    function closeOffering(uint256 offeringId) external onlyRole(OPERATOR_ROLE) nonReentrant {
        Offering storage offering = _offerings[offeringId];
        if (!offering.active) revert InactiveOffering(offeringId);
        uint256 remaining = offering.unitsAvailable;
        offering.active = false;
        offering.unitsAvailable = 0;
        if (remaining > 0) {
            landToken.safeTransferFrom(address(this), landToken.treasury(), offering.tokenId, remaining, "");
        }
        emit OfferingClosed(offeringId, remaining);
    }

    function buyPrimary(uint256 offeringId, uint256 units) external nonReentrant whenNotPaused onlyVerified {
        _buyPrimary(offeringId, units, _noPermit());
    }

    function buyPrimaryWithPermit(
        uint256 offeringId,
        uint256 units,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant whenNotPaused onlyVerified {
        _buyPrimary(offeringId, units, PermitSignature(deadline, v, r, s));
    }

    function _buyPrimary(uint256 offeringId, uint256 units, PermitSignature memory signature) private {
        Offering storage offering = _offerings[offeringId];
        if (!offering.active) revert InactiveOffering(offeringId);
        if (units == 0) revert ZeroAmount();
        if (units > offering.unitsAvailable) revert InsufficientUnits(units, offering.unitsAvailable);

        uint256 cost = units * offering.pricePerUnit;
        offering.unitsAvailable -= units;
        offering.unitsSold += units;

        if (cost > 0) {
            _collect(landToken.treasury(), cost, signature);
        }
        landToken.safeTransferFrom(address(this), msg.sender, offering.tokenId, units, "");

        emit PrimaryTrade(offeringId, msg.sender, offering.tokenId, units, offering.pricePerUnit, cost);
    }

    function createListing(uint256 tokenId, uint256 units, uint256 pricePerUnit)
        external
        nonReentrant
        whenNotPaused
        onlyVerified
        returns (uint256 listingId)
    {
        if (units == 0) revert ZeroAmount();
        listingId = ++listingCount;
        _listings[listingId] = Listing(msg.sender, tokenId, pricePerUnit, units, true);
        landToken.safeTransferFrom(msg.sender, address(this), tokenId, units, "");
        emit ListingCreated(listingId, msg.sender, tokenId, units, pricePerUnit);
    }

    function cancelListing(uint256 listingId) external nonReentrant {
        Listing storage listing = _listings[listingId];
        if (!listing.active) revert InactiveListing(listingId);
        if (listing.seller != msg.sender && !hasRole(OPERATOR_ROLE, msg.sender)) revert NotSeller(msg.sender);
        uint256 remaining = listing.unitsAvailable;
        listing.active = false;
        listing.unitsAvailable = 0;
        landToken.safeTransferFrom(address(this), listing.seller, listing.tokenId, remaining, "");
        emit ListingCancelled(listingId, remaining);
    }

    function recoverListing(uint256 listingId) external onlyRole(OPERATOR_ROLE) nonReentrant {
        Listing storage listing = _listings[listingId];
        if (!listing.active) revert InactiveListing(listingId);
        address seller = listing.seller;
        if (identityRegistry.isVerified(seller)) revert SellerStillVerified(seller);
        uint256 remaining = listing.unitsAvailable;
        listing.active = false;
        listing.unitsAvailable = 0;
        address treasury = landToken.treasury();
        landToken.safeTransferFrom(address(this), treasury, listing.tokenId, remaining, "");
        emit ListingRecovered(listingId, seller, treasury, listing.tokenId, remaining);
    }

    function buyListing(uint256 listingId, uint256 units) external nonReentrant whenNotPaused onlyVerified {
        _buyListing(listingId, units, _noPermit());
    }

    function buyListingWithPermit(
        uint256 listingId,
        uint256 units,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant whenNotPaused onlyVerified {
        _buyListing(listingId, units, PermitSignature(deadline, v, r, s));
    }

    function _buyListing(uint256 listingId, uint256 units, PermitSignature memory signature) private {
        Listing storage listing = _listings[listingId];
        if (!listing.active) revert InactiveListing(listingId);
        if (listing.seller == msg.sender) revert SelfTrade();
        if (!identityRegistry.isVerified(listing.seller)) revert NotVerified(listing.seller);
        if (units == 0) revert ZeroAmount();
        if (units > listing.unitsAvailable) revert InsufficientUnits(units, listing.unitsAvailable);

        uint256 cost = units * listing.pricePerUnit;
        listing.unitsAvailable -= units;
        if (listing.unitsAvailable == 0) {
            listing.active = false;
        }

        if (cost > 0) {
            _collect(listing.seller, cost, signature);
        }
        landToken.safeTransferFrom(address(this), msg.sender, listing.tokenId, units, "");

        emit SecondaryTrade(listingId, listing.seller, msg.sender, listing.tokenId, units, listing.pricePerUnit, cost);
    }

    function openRedemption(uint256 tokenId, uint256 pricePerUnit, uint256 maxUnits)
        external
        onlyRole(OPERATOR_ROLE)
        nonReentrant
        whenNotPaused
        returns (uint256 windowId)
    {
        return _openRedemption(tokenId, pricePerUnit, maxUnits, _noPermit());
    }

    function openRedemptionWithPermit(
        uint256 tokenId,
        uint256 pricePerUnit,
        uint256 maxUnits,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external onlyRole(OPERATOR_ROLE) nonReentrant whenNotPaused returns (uint256 windowId) {
        return _openRedemption(tokenId, pricePerUnit, maxUnits, PermitSignature(deadline, v, r, s));
    }

    function _openRedemption(
        uint256 tokenId,
        uint256 pricePerUnit,
        uint256 maxUnits,
        PermitSignature memory signature
    ) private returns (uint256 windowId) {
        if (maxUnits == 0) revert ZeroAmount();
        uint256 funds = pricePerUnit * maxUnits;
        windowId = ++redemptionCount;
        _redemptions[windowId] = RedemptionWindow(tokenId, pricePerUnit, maxUnits, 0, funds, true);
        if (funds > 0) {
            _collect(address(this), funds, signature);
        }
        emit RedemptionOpened(windowId, tokenId, pricePerUnit, maxUnits);
    }

    function redeem(uint256 windowId, uint256 units) external nonReentrant whenNotPaused onlyVerified {
        RedemptionWindow storage window = _redemptions[windowId];
        if (!window.active) revert InactiveRedemption(windowId);
        if (units == 0) revert ZeroAmount();
        if (units > window.unitsRemaining) revert InsufficientUnits(units, window.unitsRemaining);

        uint256 payout = units * window.pricePerUnit;
        window.unitsRemaining -= units;
        window.unitsRedeemed += units;
        window.escrowedFunds -= payout;

        landToken.safeTransferFrom(msg.sender, landToken.treasury(), window.tokenId, units, "");
        if (payout > 0) {
            settlementToken.safeTransfer(msg.sender, payout);
        }

        emit AssetRedeemed(windowId, msg.sender, window.tokenId, units, payout);
    }

    function closeRedemption(uint256 windowId) external onlyRole(OPERATOR_ROLE) nonReentrant {
        RedemptionWindow storage window = _redemptions[windowId];
        if (!window.active) revert InactiveRedemption(windowId);
        uint256 refund = window.escrowedFunds;
        window.active = false;
        window.escrowedFunds = 0;
        window.unitsRemaining = 0;
        if (refund > 0) {
            settlementToken.safeTransfer(landToken.treasury(), refund);
        }
        emit RedemptionClosed(windowId, refund);
    }

    function _noPermit() private pure returns (PermitSignature memory) {
        return PermitSignature(0, 0, 0, 0);
    }

    function _collect(address recipient, uint256 amount, PermitSignature memory signature) private {
        if (signature.deadline != 0) {
            try IERC20Permit(address(settlementToken)).permit(
                msg.sender, address(this), amount, signature.deadline, signature.v, signature.r, signature.s
            ) {} catch {}
        }
        settlementToken.safeTransferFrom(msg.sender, recipient, amount);
    }

    function getOffering(uint256 offeringId) external view returns (Offering memory) {
        return _offerings[offeringId];
    }

    function getListing(uint256 listingId) external view returns (Listing memory) {
        return _listings[listingId];
    }

    function getRedemption(uint256 windowId) external view returns (RedemptionWindow memory) {
        return _redemptions[windowId];
    }

    function pause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(DEFAULT_ADMIN_ROLE) {
        _unpause();
    }

    function supportsInterface(bytes4 interfaceId)
        public
        view
        override(AccessControl, ERC1155Holder)
        returns (bool)
    {
        return super.supportsInterface(interfaceId);
    }
}
