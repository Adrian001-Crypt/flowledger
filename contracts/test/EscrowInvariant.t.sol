// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {FlowEscrow} from "../src/FlowEscrow.sol";
import {MockUSDC} from "../src/mocks/MockUSDC.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev Randomly drives payer/payee actions across several projects.
contract EscrowHandler is Test {
    FlowEscrow public escrow;
    MockUSDC public usdc;
    address public payer = makeAddr("payer");
    address public payee = makeAddr("payee");
    uint256 public paidOut; // sum of all tokens that left the escrow

    constructor(FlowEscrow e, MockUSDC u) {
        escrow = e;
        usdc = u;
        usdc.mint(payer, 1_000_000e6);
        vm.prank(payer);
        usdc.approve(address(escrow), type(uint256).max);
    }

    function create(uint8 n, uint64 seed) external {
        n = uint8(bound(n, 1, 5));
        uint128[] memory a = new uint128[](n);
        uint64[] memory d = new uint64[](n);
        for (uint256 i; i < n; ++i) {
            a[i] = uint128(bound(uint256(keccak256(abi.encode(seed, i))), 1, 5_000e6));
            d[i] = uint64(block.timestamp + 1 days + i * 1 days);
        }
        vm.prank(payer);
        escrow.createProject(payee, 0, a, d, 1 days);
    }

    function _pid(uint256 s) internal view returns (uint256) {
        uint256 c = escrow.projectCount();
        return c == 0 ? 0 : (s % c) + 1;
    }

    function fund(uint256 s, uint128 amt) external {
        uint256 id = _pid(s);
        if (id == 0) return;
        FlowEscrow.Project memory p = escrow.getProject(id);
        if (p.funded >= p.total) return;
        amt = uint128(bound(amt, 1, p.total - p.funded));
        vm.prank(payer);
        try escrow.fund(id, amt) {} catch {}
    }

    function submit(uint256 s, uint8 idx) external {
        uint256 id = _pid(s);
        if (id == 0) return;
        vm.prank(payee);
        try escrow.submitDelivery(id, idx % 5, keccak256("d")) {} catch {}
    }

    function approve(uint256 s, uint8 idx) external {
        uint256 id = _pid(s);
        if (id == 0) return;
        uint256 b = usdc.balanceOf(address(escrow));
        vm.prank(payer);
        try escrow.approveMilestone(id, idx % 5) {} catch {}
        paidOut += b - usdc.balanceOf(address(escrow));
    }

    function reject(uint256 s, uint8 idx) external {
        uint256 id = _pid(s);
        if (id == 0) return;
        vm.prank(payer);
        try escrow.rejectDelivery(id, idx % 5, 0) {} catch {}
    }

    function reclaim(uint256 s, uint8 idx) external {
        uint256 id = _pid(s);
        if (id == 0) return;
        uint256 b = usdc.balanceOf(address(escrow));
        vm.prank(payer);
        try escrow.reclaimOverdue(id, idx % 5) {} catch {}
        paidOut += b - usdc.balanceOf(address(escrow));
    }

    function timeout(uint256 s, uint8 idx) external {
        uint256 id = _pid(s);
        if (id == 0) return;
        uint256 b = usdc.balanceOf(address(escrow));
        vm.prank(payee);
        try escrow.releaseAfterReview(id, idx % 5) {} catch {}
        paidOut += b - usdc.balanceOf(address(escrow));
    }

    function warp(uint32 dt) external {
        vm.warp(block.timestamp + bound(dt, 1, 10 days));
    }
}

contract EscrowInvariantTest is Test {
    FlowEscrow internal escrow;
    MockUSDC internal usdc;
    EscrowHandler internal handler;

    function setUp() public {
        usdc = new MockUSDC();
        escrow = new FlowEscrow(IERC20(address(usdc)));
        handler = new EscrowHandler(escrow, usdc);
        targetContract(address(handler));
    }

    /// Token balance equals the sum of per-project escrow; nothing is created or lost.
    function invariant_BalanceEqualsSumOfEscrow() public view {
        uint256 sum;
        uint256 funded;
        uint256 out;
        for (uint256 id = 1; id <= escrow.projectCount(); ++id) {
            FlowEscrow.Project memory p = escrow.getProject(id);
            sum += escrow.available(id);
            funded += p.funded;
            out += uint256(p.released) + p.refunded;
            assertLe(p.funded, p.total);
            assertLe(uint256(p.released) + p.refunded, p.funded);
        }
        assertEq(usdc.balanceOf(address(escrow)), sum);
        assertEq(funded - out, sum);
        assertEq(out, handler.paidOut());
    }

    /// Escrow never drops below the sum of submitted milestones, and never exceeds unpaid milestones.
    function invariant_EscrowCoversSubmittedAndBoundedByActive() public view {
        for (uint256 id = 1; id <= escrow.projectCount(); ++id) {
            FlowEscrow.Milestone[] memory ms = escrow.getMilestones(id);
            uint256 submitted;
            uint256 active;
            for (uint256 i; i < ms.length; ++i) {
                if (ms[i].status == FlowEscrow.MilestoneStatus.Submitted) submitted += ms[i].amount;
                if (
                    ms[i].status == FlowEscrow.MilestoneStatus.Submitted
                        || ms[i].status == FlowEscrow.MilestoneStatus.Pending
                ) active += ms[i].amount;
            }
            uint256 avail = escrow.available(id);
            assertGe(avail, submitted);
            assertLe(avail, active);
        }
    }
}
