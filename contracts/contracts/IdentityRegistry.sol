// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

contract IdentityRegistry is AccessControl {
    bytes32 public constant KYC_AGENT_ROLE = keccak256("KYC_AGENT_ROLE");

    struct Identity {
        bool verified;
        uint16 countryCode;
        uint64 verifiedAt;
    }

    mapping(address => Identity) private _identities;

    event IdentityVerified(address indexed account, uint16 countryCode);
    event IdentityRevoked(address indexed account);

    error ZeroAddress();
    error AlreadyVerified(address account);
    error NotRegistered(address account);

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(KYC_AGENT_ROLE, admin);
    }

    function verify(address account, uint16 countryCode) external onlyRole(KYC_AGENT_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        if (_identities[account].verified) revert AlreadyVerified(account);
        _identities[account] = Identity(true, countryCode, uint64(block.timestamp));
        emit IdentityVerified(account, countryCode);
    }

    function revoke(address account) external onlyRole(KYC_AGENT_ROLE) {
        if (!_identities[account].verified) revert NotRegistered(account);
        _identities[account].verified = false;
        emit IdentityRevoked(account);
    }

    function isVerified(address account) external view returns (bool) {
        return _identities[account].verified;
    }

    function identityOf(address account) external view returns (Identity memory) {
        return _identities[account];
    }
}
