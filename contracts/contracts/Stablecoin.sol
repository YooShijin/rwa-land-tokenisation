// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

contract Stablecoin is ERC20, AccessControl, Pausable {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");
    bytes32 public constant COMPLIANCE_ROLE = keccak256("COMPLIANCE_ROLE");
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    uint8 private immutable _decimals;
    mapping(address => bool) private _frozen;
    bool private _wiping;

    uint256 public totalMinted;
    uint256 public totalRedeemed;

    event Minted(address indexed to, uint256 amount, bytes32 indexed ref);
    event Redeemed(address indexed holder, uint256 amount, bytes32 indexed ref);
    event AccountFrozen(address indexed account);
    event AccountUnfrozen(address indexed account);
    event FrozenFundsWiped(address indexed account, uint256 amount);

    error ZeroAddress();
    error ZeroAmount();
    error AccountIsFrozen(address account);
    error AccountNotFrozen(address account);

    constructor(string memory name_, string memory symbol_, uint8 decimals_, address admin) ERC20(name_, symbol_) {
        if (admin == address(0)) revert ZeroAddress();
        _decimals = decimals_;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, admin);
        _grantRole(COMPLIANCE_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
    }

    function decimals() public view override returns (uint8) {
        return _decimals;
    }

    function mint(address to, uint256 amount, bytes32 ref) external onlyRole(MINTER_ROLE) {
        if (to == address(0)) revert ZeroAddress();
        if (amount == 0) revert ZeroAmount();
        totalMinted += amount;
        _mint(to, amount);
        emit Minted(to, amount, ref);
    }

    function redeem(uint256 amount, bytes32 ref) external {
        if (amount == 0) revert ZeroAmount();
        totalRedeemed += amount;
        _burn(msg.sender, amount);
        emit Redeemed(msg.sender, amount, ref);
    }

    function freeze(address account) external onlyRole(COMPLIANCE_ROLE) {
        if (account == address(0)) revert ZeroAddress();
        _frozen[account] = true;
        emit AccountFrozen(account);
    }

    function unfreeze(address account) external onlyRole(COMPLIANCE_ROLE) {
        if (!_frozen[account]) revert AccountNotFrozen(account);
        _frozen[account] = false;
        emit AccountUnfrozen(account);
    }

    function wipeFrozenFunds(address account) external onlyRole(COMPLIANCE_ROLE) {
        if (!_frozen[account]) revert AccountNotFrozen(account);
        uint256 amount = balanceOf(account);
        if (amount == 0) revert ZeroAmount();
        _wiping = true;
        _burn(account, amount);
        _wiping = false;
        emit FrozenFundsWiped(account, amount);
    }

    function isFrozen(address account) external view returns (bool) {
        return _frozen[account];
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }

    function _update(address from, address to, uint256 value) internal override {
        if (!_wiping) {
            _requireNotPaused();
            if (_frozen[from]) revert AccountIsFrozen(from);
            if (_frozen[to]) revert AccountIsFrozen(to);
            if (_frozen[msg.sender]) revert AccountIsFrozen(msg.sender);
        }
        super._update(from, to, value);
    }
}
