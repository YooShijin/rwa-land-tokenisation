// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC1155Holder} from "@openzeppelin/contracts/token/ERC1155/utils/ERC1155Holder.sol";
import {Address} from "@openzeppelin/contracts/utils/Address.sol";

contract ReentrantTrader is ERC1155Holder {
    using Address for address;

    address private _target;
    bytes private _payload;

    bool public attempted;
    bool public succeeded;
    bytes public result;

    function arm(address target, bytes calldata payload) external {
        _target = target;
        _payload = payload;
        attempted = false;
    }

    function execute(address target, bytes calldata data) external {
        target.functionCall(data);
    }

    function onERC1155Received(address operator, address from, uint256 id, uint256 value, bytes memory data)
        public
        override
        returns (bytes4)
    {
        if (_target != address(0) && !attempted) {
            attempted = true;
            (succeeded, result) = _target.call(_payload);
        }
        return super.onERC1155Received(operator, from, id, value, data);
    }
}
