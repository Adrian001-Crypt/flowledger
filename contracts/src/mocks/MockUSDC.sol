// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/// @notice LOCAL DEVELOPMENT ONLY. 6-decimal stand-in for the Arc USDC ERC-20 interface.
///         Anyone can mint up to 1,000,000 units per call. Never deploy to a live network.
contract MockUSDC is ERC20 {
    uint256 public constant MAX_MINT = 1_000_000e6;

    constructor() ERC20("Mock USD Coin (local)", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        require(amount <= MAX_MINT, "MockUSDC: mint cap");
        _mint(to, amount);
    }
}
