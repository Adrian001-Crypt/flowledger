// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";

/// @dev Token that burns 1% on transfer, to prove balance-delta checks reject it.
contract FeeToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {}

    function mint(address to, uint256 a) external {
        _mint(to, a);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 fee = value / 100;
            super._update(from, address(0xdead), fee);
            value -= fee;
        }
        super._update(from, to, value);
    }
}

abstract contract BaseTest is Test {
    MockUSDC internal usdc;
    address internal client = makeAddr("client");
    address internal studio = makeAddr("studio");
    address internal stranger = makeAddr("stranger");
    uint256 internal constant USDC = 1e6;

    function _setUpToken() internal {
        usdc = new MockUSDC();
        usdc.mint(client, 1_000_000 * USDC);
        usdc.mint(studio, 1_000_000 * USDC);
    }
}
