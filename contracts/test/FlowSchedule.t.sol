// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest, FeeToken} from "./Base.t.sol";
import {FlowSchedule} from "../src/FlowSchedule.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract FlowScheduleTest is BaseTest {
    FlowSchedule internal sched;
    address internal member = makeAddr("member");

    function setUp() public {
        _setUpToken();
        sched = new FlowSchedule(IERC20(address(usdc)));
        vm.prank(studio);
        usdc.approve(address(sched), type(uint256).max);
    }

    function _schedule(uint64 delay) internal returns (uint256 id, uint64 at) {
        at = uint64(block.timestamp + delay);
        vm.prank(studio);
        id = sched.schedule(member, 750e6, at, keccak256("memo"));
    }

    function test_ScheduleEscrowsFunds() public {
        (uint256 id,) = _schedule(7 days);
        assertEq(usdc.balanceOf(address(sched)), 750e6);
        assertEq(uint8(sched.getPayment(id).status), uint8(FlowSchedule.Status.Scheduled));
        assertFalse(sched.isClaimable(id));
    }

    function test_EarlyReleaseFails() public {
        (uint256 id, uint64 at) = _schedule(7 days);
        vm.warp(at - 1);
        vm.expectRevert(FlowSchedule.TooEarly.selector);
        sched.release(id);
    }

    function test_ReleaseAtExactTimeByAnyone() public {
        (uint256 id, uint64 at) = _schedule(7 days);
        vm.warp(at);
        assertTrue(sched.isClaimable(id));
        vm.prank(stranger); // keeper / anyone may trigger; funds still go to payee
        sched.release(id);
        assertEq(usdc.balanceOf(member), 750e6);
        assertEq(usdc.balanceOf(stranger), 0);
    }

    function test_DoubleReleaseFails() public {
        (uint256 id, uint64 at) = _schedule(1 days);
        vm.warp(at);
        sched.release(id);
        vm.expectRevert(FlowSchedule.BadStatus.selector);
        sched.release(id);
    }

    function test_CancelBeforeReleaseRefunds() public {
        (uint256 id, uint64 at) = _schedule(7 days);
        vm.warp(at - 1);
        uint256 before = usdc.balanceOf(studio);
        vm.prank(studio);
        sched.cancel(id);
        assertEq(usdc.balanceOf(studio) - before, 750e6);
        vm.expectRevert(FlowSchedule.BadStatus.selector);
        sched.release(id);
    }

    function test_CancelAtReleaseTimeFails() public {
        (uint256 id, uint64 at) = _schedule(7 days);
        vm.warp(at);
        vm.prank(studio);
        vm.expectRevert(FlowSchedule.TooLate.selector);
        sched.cancel(id);
    }

    function test_CancelAfterPaidFails() public {
        (uint256 id, uint64 at) = _schedule(1 days);
        vm.warp(at);
        sched.release(id);
        vm.prank(studio);
        vm.expectRevert(FlowSchedule.BadStatus.selector);
        sched.cancel(id);
    }

    function test_OnlyPayerCancels() public {
        (uint256 id,) = _schedule(7 days);
        vm.prank(member);
        vm.expectRevert(FlowSchedule.NotPayer.selector);
        sched.cancel(id);
    }

    function test_Validation() public {
        vm.startPrank(studio);
        vm.expectRevert(FlowSchedule.InvalidParams.selector);
        sched.schedule(address(0), 1, uint64(block.timestamp + 1), 0);
        vm.expectRevert(FlowSchedule.InvalidParams.selector);
        sched.schedule(member, 0, uint64(block.timestamp + 1), 0);
        vm.expectRevert(FlowSchedule.InvalidParams.selector);
        sched.schedule(member, 1, uint64(block.timestamp), 0);
        vm.expectRevert(FlowSchedule.InvalidParams.selector);
        sched.schedule(studio, 1, uint64(block.timestamp + 1), 0);
        vm.expectRevert(FlowSchedule.InvalidParams.selector);
        sched.schedule(member, 1, uint64(block.timestamp + 6 * 365 days), 0);
        vm.stopPrank();
    }

    function test_RejectsFeeOnTransferToken() public {
        FeeToken fee = new FeeToken();
        FlowSchedule s = new FlowSchedule(IERC20(address(fee)));
        fee.mint(studio, 1_000e6);
        vm.startPrank(studio);
        fee.approve(address(s), type(uint256).max);
        vm.expectRevert(FlowSchedule.TransferMismatch.selector);
        s.schedule(member, 100e6, uint64(block.timestamp + 1 days), 0);
        vm.stopPrank();
    }

    function testFuzz_CancelClaimRace(uint64 delay, uint64 t) public {
        delay = uint64(bound(delay, 1, 365 days));
        (uint256 id, uint64 at) = _schedule(delay);
        t = uint64(bound(t, block.timestamp, uint256(at) + 30 days));
        vm.warp(t);
        if (t < at) {
            vm.expectRevert(FlowSchedule.TooEarly.selector);
            sched.release(id);
            vm.prank(studio);
            sched.cancel(id);
        } else {
            vm.prank(studio);
            vm.expectRevert(FlowSchedule.TooLate.selector);
            sched.cancel(id);
            sched.release(id);
        }
        // Exactly one terminal outcome, contract emptied.
        assertEq(usdc.balanceOf(address(sched)), 0);
        assertEq(usdc.balanceOf(member), 1_000_000e6 - usdc.balanceOf(studio));
    }
}
