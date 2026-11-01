// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {FlowEscrow} from "../src/FlowEscrow.sol";
import {FlowSplitter} from "../src/FlowSplitter.sol";
import {FlowSchedule} from "../src/FlowSchedule.sol";

/// @notice Deploys the three FlowLedger contracts against an existing USDC ERC-20 interface.
///         Arc (mainnet and testnet) USDC ERC-20 interface: 0x3600000000000000000000000000000000000000.
/// Usage (signer chosen by the operator, e.g. --account / --ledger; never commit keys):
///   USDC_ADDRESS=0x3600000000000000000000000000000000000000 \
///   forge script script/Deploy.s.sol --rpc-url $ARC_RPC_URL --broadcast --with-gas-price 25gwei --account <name>
contract Deploy is Script {
    function run() external {
        address usdc = vm.envAddress("USDC_ADDRESS");
        require(usdc.code.length > 0, "USDC_ADDRESS has no code on this network");
        vm.startBroadcast();
        FlowEscrow escrow = new FlowEscrow(IERC20(usdc));
        FlowSplitter splitter = new FlowSplitter(IERC20(usdc));
        FlowSchedule schedule = new FlowSchedule(IERC20(usdc));
        vm.stopBroadcast();
        console2.log("chainId", block.chainid);
        console2.log("FlowEscrow", address(escrow));
        console2.log("FlowSplitter", address(splitter));
        console2.log("FlowSchedule", address(schedule));
        console2.log("blockNumber", block.number);
    }
}
