// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest} from "./Base.t.sol";
import {FlowSplitter} from "../src/FlowSplitter.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract FlowSplitterTest is BaseTest {
    FlowSplitter internal splitter;
    address internal a = makeAddr("a");
    address internal b = makeAddr("b");
    address internal c = makeAddr("c");

    function setUp() public {
        _setUpToken();
        splitter = new FlowSplitter(IERC20(address(usdc)));
        vm.prank(studio);
        usdc.approve(address(splitter), type(uint256).max);
    }

    function _three() internal view returns (address[] memory r, uint16[] memory bps) {
        r = new address[](3);
        r[0] = a;
        r[1] = b;
        r[2] = c;
        bps = new uint16[](3);
        bps[0] = 5_000;
        bps[1] = 3_000;
        bps[2] = 2_000;
    }

    function test_SplitExact() public {
        (address[] memory r, uint16[] memory bps) = _three();
        vm.prank(studio);
        uint256 id = splitter.split(r, bps, 1_000e6, keccak256("project-1"));
        assertEq(id, 1);
        assertEq(usdc.balanceOf(a), 500e6);
        assertEq(usdc.balanceOf(b), 300e6);
        assertEq(usdc.balanceOf(c), 200e6);
        assertEq(usdc.balanceOf(address(splitter)), 0);
    }

    function test_RemainderGoesToFirst() public {
        address[] memory r = new address[](3);
        r[0] = a;
        r[1] = b;
        r[2] = c;
        uint16[] memory bps = new uint16[](3);
        bps[0] = 3_334;
        bps[1] = 3_333;
        bps[2] = 3_333;
        vm.prank(studio);
        splitter.split(r, bps, 100, 0); // 33.34 / 33.33 / 33.33 => 33,33,33 + 1 remainder
        assertEq(usdc.balanceOf(a), 34);
        assertEq(usdc.balanceOf(b), 33);
        assertEq(usdc.balanceOf(c), 33);
    }

    function test_RevertsBpsNotTotal() public {
        (address[] memory r, uint16[] memory bps) = _three();
        bps[2] = 1_999;
        vm.prank(studio);
        vm.expectRevert(FlowSplitter.BpsNotTotal.selector);
        splitter.split(r, bps, 1_000e6, 0);
    }

    function test_RevertsDuplicate() public {
        (address[] memory r, uint16[] memory bps) = _three();
        r[2] = a;
        vm.prank(studio);
        vm.expectRevert(FlowSplitter.DuplicateRecipient.selector);
        splitter.split(r, bps, 1_000e6, 0);
    }

    function test_RevertsZeroAddress() public {
        (address[] memory r, uint16[] memory bps) = _three();
        r[1] = address(0);
        vm.prank(studio);
        vm.expectRevert(FlowSplitter.ZeroAddress.selector);
        splitter.split(r, bps, 1_000e6, 0);
    }

    function test_RevertsShareTooSmall() public {
        (address[] memory r, uint16[] memory bps) = _three();
        vm.prank(studio);
        vm.expectRevert(FlowSplitter.ShareTooSmall.selector);
        splitter.split(r, bps, 4, 0); // 20% of 4 = 0.8 -> 0
    }

    function test_RevertsZeroBpsAndLengthMismatch() public {
        (address[] memory r, uint16[] memory bps) = _three();
        bps[0] = 0;
        bps[1] = 8_000;
        vm.prank(studio);
        vm.expectRevert(FlowSplitter.InvalidParams.selector);
        splitter.split(r, bps, 1_000e6, 0);
        uint16[] memory two = new uint16[](2);
        vm.prank(studio);
        vm.expectRevert(FlowSplitter.InvalidParams.selector);
        splitter.split(r, two, 1_000e6, 0);
    }

    function test_RevertsInsufficientBalance() public {
        (address[] memory r, uint16[] memory bps) = _three();
        vm.prank(stranger);
        vm.expectRevert();
        splitter.split(r, bps, 1_000e6, 0);
    }

    function testFuzz_Conservation(uint64 amount, uint16 b0, uint16 b1) public {
        b0 = uint16(bound(b0, 1, 9_998));
        b1 = uint16(bound(b1, 1, 9_999 - b0));
        uint16 b2 = 10_000 - b0 - b1;
        amount = uint64(bound(amount, 10_000, 1_000_000e6));
        address[] memory r = new address[](3);
        r[0] = a;
        r[1] = b;
        r[2] = c;
        uint16[] memory bps = new uint16[](3);
        bps[0] = b0;
        bps[1] = b1;
        bps[2] = b2;
        uint256 before = usdc.balanceOf(studio);
        vm.prank(studio);
        splitter.split(r, bps, amount, 0);
        assertEq(before - usdc.balanceOf(studio), amount);
        assertEq(usdc.balanceOf(a) + usdc.balanceOf(b) + usdc.balanceOf(c), amount);
        // Remainder is bounded by recipient count.
        assertLe(usdc.balanceOf(a) - (uint256(amount) * b0) / 10_000, 2);
    }
}
