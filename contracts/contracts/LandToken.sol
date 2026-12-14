// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC1155} from "@openzeppelin/contracts/token/ERC1155/ERC1155.sol";
import {ERC1155Supply} from "@openzeppelin/contracts/token/ERC1155/extensions/ERC1155Supply.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IdentityRegistry} from "./IdentityRegistry.sol";

contract LandToken is ERC1155Supply, AccessControl, Pausable {
    bytes32 public constant ISSUER_ROLE = keccak256("ISSUER_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    struct LandAsset {
        string parcelId;
        string location;
        uint256 areaSqm;
        uint256 valuation;
        uint256 totalUnits;
        bytes32 documentHash;
        string metadataURI;
        uint64 issuedAt;
    }

    IdentityRegistry public immutable identityRegistry;
    address public treasury;
    uint256 public assetCount;

    mapping(uint256 => LandAsset) private _assets;
    mapping(bytes32 => uint256) private _tokenIdByParcel;

    event LandAssetIssued(
        uint256 indexed tokenId,
        string parcelId,
        uint256 totalUnits,
        uint256 valuation,
        bytes32 documentHash,
        address indexed treasury
    );
    event TreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);

    error ZeroAddress();
    error InvalidUnits();
    error ParcelAlreadyTokenised(string parcelId, uint256 tokenId);
    error UnknownAsset(uint256 tokenId);
    error NotVerified(address account);

    constructor(IdentityRegistry registry, address admin, address treasury_) ERC1155("") {
        if (address(registry) == address(0) || admin == address(0) || treasury_ == address(0)) revert ZeroAddress();
        identityRegistry = registry;
        treasury = treasury_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
    }

    function issueLandAsset(
        string calldata parcelId,
        string calldata location,
        uint256 areaSqm,
        uint256 valuation,
        uint256 totalUnits,
        bytes32 documentHash,
        string calldata metadataURI
    ) external onlyRole(ISSUER_ROLE) returns (uint256 tokenId) {
        if (totalUnits == 0) revert InvalidUnits();
        bytes32 parcelKey = keccak256(bytes(parcelId));
        uint256 existing = _tokenIdByParcel[parcelKey];
        if (existing != 0) revert ParcelAlreadyTokenised(parcelId, existing);

        tokenId = ++assetCount;
        _tokenIdByParcel[parcelKey] = tokenId;
        _assets[tokenId] = LandAsset({
            parcelId: parcelId,
            location: location,
            areaSqm: areaSqm,
            valuation: valuation,
            totalUnits: totalUnits,
            documentHash: documentHash,
            metadataURI: metadataURI,
            issuedAt: uint64(block.timestamp)
        });

        _mint(treasury, tokenId, totalUnits, "");
        emit LandAssetIssued(tokenId, parcelId, totalUnits, valuation, documentHash, treasury);
    }

    function assetOf(uint256 tokenId) external view returns (LandAsset memory) {
        if (tokenId == 0 || tokenId > assetCount) revert UnknownAsset(tokenId);
        return _assets[tokenId];
    }

    function tokenIdOfParcel(string calldata parcelId) external view returns (uint256) {
        return _tokenIdByParcel[keccak256(bytes(parcelId))];
    }

    function uri(uint256 tokenId) public view override returns (string memory) {
        return _assets[tokenId].metadataURI;
    }

    function setTreasury(address newTreasury) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (newTreasury == address(0)) revert ZeroAddress();
        emit TreasuryUpdated(treasury, newTreasury);
        treasury = newTreasury;
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC1155, AccessControl) returns (bool) {
        return super.supportsInterface(interfaceId);
    }

    function _update(address from, address to, uint256[] memory ids, uint256[] memory values)
        internal
        override
        whenNotPaused
    {
        if (from != address(0) && !identityRegistry.isVerified(from)) revert NotVerified(from);
        if (to != address(0) && !identityRegistry.isVerified(to)) revert NotVerified(to);
        super._update(from, to, ids, values);
    }
}
