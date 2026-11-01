// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {BaseTest, FeeToken} from "./Base.t.sol";
import {FlowEscrow} from "../src/FlowEscrow.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

contract FlowEscrowTest is BaseTest {
    FlowEscrow internal escrow;
    uint256 internal clientPk;
    uint256 internal studioPk;

    uint64 internal constant REVIEW = 3 days;

    function setUp() public {
        (client, clientPk) = makeAddrAndKey("client");
        (studio, studioPk) = makeAddrAndKey("studio");
        _setUpToken();
        escrow = new FlowEscrow(IERC20(address(usdc)));
        vm.prank(client);
        usdc.approve(address(escrow), type(uint256).max);
    }

    // ------------------------------------------------------------ helpers

    function _create() internal returns (uint256 id) {
        uint128[] memory amounts = new uint128[](3);
        amounts[0] = 1_000 * 1e6;
        amounts[1] = 2_000 * 1e6;
        amounts[2] = 1_500 * 1e6;
        uint64[] memory due = new uint64[](3);
        due[0] = uint64(block.timestamp + 10 days);
        due[1] = uint64(block.timestamp + 20 days);
        due[2] = uint64(block.timestamp + 30 days);
        vm.prank(client);
        id = escrow.createProject(studio, keccak256("meta"), amounts, due, REVIEW);
    }

    function _createFunded() internal returns (uint256 id) {
        id = _create();
        vm.prank(client);
        escrow.fund(id, 4_500 * 1e6);
    }

    function _submit(uint256 id, uint256 idx) internal {
        vm.prank(studio);
        escrow.submitDelivery(id, idx, keccak256(abi.encode("delivery", idx)));
    }

    function _sign(uint256 pk, uint256 id, uint256 payeeAmt, uint256 payerAmt, uint256 nonce, uint256 deadline)
        internal
        view
        returns (bytes memory)
    {
        bytes32 digest = escrow.settlementDigest(id, payeeAmt, payerAmt, nonce, deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return abi.encodePacked(r, s, v);
    }

    function _nonce(uint256 id) internal view returns (uint256) {
        return escrow.getProject(id).settlementNonce;
    }

    // ------------------------------------------------------------ happy path

    function test_FullLifecycle() public {
        uint256 id = _createFunded();
        FlowEscrow.Project memory p = escrow.getProject(id);
        assertEq(uint8(p.status), uint8(FlowEscrow.ProjectStatus.Active));
        assertEq(p.total, 4_500e6);
        assertEq(escrow.available(id), 4_500e6);

        for (uint256 i; i < 3; ++i) {
            _submit(id, i);
            vm.prank(client);
            escrow.approveMilestone(id, i);
        }
        p = escrow.getProject(id);
        assertEq(uint8(p.status), uint8(FlowEscrow.ProjectStatus.Completed));
        assertEq(p.released, 4_500e6);
        assertEq(escrow.available(id), 0);
        assertEq(usdc.balanceOf(address(escrow)), 0);
        assertEq(usdc.balanceOf(studio), 1_000_000e6 + 4_500e6);
    }

    function test_PartialFundingAndCoverage() public {
        uint256 id = _create();
        vm.prank(client);
        escrow.fund(id, 1_000e6);
        assertTrue(escrow.isCovered(id, 0));
        assertFalse(escrow.isCovered(id, 1));
        _submit(id, 0);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.NotCovered.selector);
        escrow.submitDelivery(id, 1, keccak256("x"));
        vm.prank(client);
        escrow.fund(id, 2_000e6);
        // m0 submitted (1000) + m1 (2000) both need coverage: 3000 available.
        _submit(id, 1);
    }

    function test_CannotRefundAboveRemainingAfterReclaim() public {
        uint256 id = _create();
        vm.prank(client);
        escrow.fund(id, 1_000e6);
        vm.warp(block.timestamp + 365 days);
        vm.prank(client);
        escrow.reclaimOverdue(id, 2); // remaining need: 3000, escrow 1000
        vm.prank(client);
        vm.expectRevert(FlowEscrow.Overfunded.selector);
        escrow.fund(id, 2_000e6 + 1);
        vm.prank(client);
        escrow.fund(id, 2_000e6);
    }

    function test_CannotOverfund() public {
        uint256 id = _create();
        vm.prank(client);
        vm.expectRevert(FlowEscrow.Overfunded.selector);
        escrow.fund(id, 4_500e6 + 1);
    }

    // ------------------------------------------------------------ access control

    function test_OnlyPayerCanFundApproveReject() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.startPrank(stranger);
        vm.expectRevert(FlowEscrow.NotPayer.selector);
        escrow.fund(id, 1);
        vm.expectRevert(FlowEscrow.NotPayer.selector);
        escrow.approveMilestone(id, 0);
        vm.expectRevert(FlowEscrow.NotPayer.selector);
        escrow.rejectDelivery(id, 0, bytes32(0));
        vm.stopPrank();
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.NotPayer.selector);
        escrow.approveMilestone(id, 0);
    }

    function test_OnlyPayeeCanSubmit() public {
        uint256 id = _createFunded();
        vm.prank(client);
        vm.expectRevert(FlowEscrow.NotPayee.selector);
        escrow.submitDelivery(id, 0, keccak256("x"));
    }

    function test_CreateValidation() public {
        uint128[] memory a = new uint128[](1);
        a[0] = 1;
        uint64[] memory d = new uint64[](1);
        d[0] = uint64(block.timestamp + 1 days);
        vm.startPrank(client);
        vm.expectRevert(FlowEscrow.InvalidParams.selector);
        escrow.createProject(address(0), 0, a, d, REVIEW);
        vm.expectRevert(FlowEscrow.InvalidParams.selector);
        escrow.createProject(client, 0, a, d, REVIEW);
        vm.expectRevert(FlowEscrow.InvalidParams.selector);
        escrow.createProject(studio, 0, a, d, 1 hours);
        a[0] = 0;
        vm.expectRevert(FlowEscrow.InvalidParams.selector);
        escrow.createProject(studio, 0, a, d, REVIEW);
        a[0] = 1;
        d[0] = uint64(block.timestamp);
        vm.expectRevert(FlowEscrow.InvalidParams.selector);
        escrow.createProject(studio, 0, a, d, REVIEW);
        vm.stopPrank();
    }

    // ------------------------------------------------------------ double / over release

    function test_DoubleReleaseFails() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.startPrank(client);
        escrow.approveMilestone(id, 0);
        vm.expectRevert(FlowEscrow.BadMilestoneStatus.selector);
        escrow.approveMilestone(id, 0);
        vm.stopPrank();
        vm.warp(block.timestamp + REVIEW + 1);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.BadMilestoneStatus.selector);
        escrow.releaseAfterReview(id, 0);
    }

    function test_CannotApproveUnsubmitted() public {
        uint256 id = _createFunded();
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadMilestoneStatus.selector);
        escrow.approveMilestone(id, 1);
    }

    function test_CannotApproveOutOfRange() public {
        uint256 id = _createFunded();
        vm.prank(client);
        vm.expectRevert(FlowEscrow.InvalidParams.selector);
        escrow.approveMilestone(id, 3);
    }

    // ------------------------------------------------------------ review timeout

    function test_ReleaseAfterReviewTimeout() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.TooEarly.selector);
        escrow.releaseAfterReview(id, 0);
        vm.warp(block.timestamp + REVIEW);
        vm.prank(studio);
        escrow.releaseAfterReview(id, 0);
        assertEq(escrow.getProject(id).released, 1_000e6);
    }

    function test_RejectThenResubmit() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.prank(client);
        escrow.rejectDelivery(id, 0, keccak256("needs changes"));
        FlowEscrow.Milestone[] memory ms = escrow.getMilestones(id);
        assertEq(uint8(ms[0].status), uint8(FlowEscrow.MilestoneStatus.Pending));
        assertTrue(ms[0].everSubmitted);
        assertEq(ms[0].rejections, 1);
        _submit(id, 0);
        vm.prank(client);
        escrow.approveMilestone(id, 0);
    }

    function test_CannotRejectAfterReviewWindow() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.warp(block.timestamp + REVIEW);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.Expired.selector);
        escrow.rejectDelivery(id, 0, 0);
    }

    /// A low-effort delivery cannot be pushed through by waiting: a rejection inside the window blocks
    /// the timeout release, a resubmission restarts the full window, and a mutual settlement is the exit.
    function test_DisputeBlocksTimeoutAndSettlementExits() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.warp(block.timestamp + REVIEW - 1);
        vm.prank(client);
        escrow.rejectDelivery(id, 0, keccak256("placeholder link"));

        vm.warp(block.timestamp + REVIEW);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.BadMilestoneStatus.selector);
        escrow.releaseAfterReview(id, 0);

        _submit(id, 0);
        vm.warp(block.timestamp + REVIEW - 1);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.TooEarly.selector);
        escrow.releaseAfterReview(id, 0);
        vm.prank(client);
        escrow.rejectDelivery(id, 0, keccak256("still incomplete"));

        // Delivered at least once, so the payer cannot reclaim alone even after the due date.
        vm.warp(block.timestamp + 365 days);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.AlreadyDelivered.selector);
        escrow.reclaimOverdue(id, 0);

        uint256 held = escrow.available(id);
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(clientPk, id, 300e6, held - 300e6, _nonce(id), deadline);
        uint256 cBefore = usdc.balanceOf(client);
        vm.prank(studio);
        escrow.settle(id, 300e6, held - 300e6, deadline, sig);
        assertEq(usdc.balanceOf(client) - cBefore, held - 300e6);
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    // ------------------------------------------------------------ reclaim (non-delivery)

    function test_ReclaimOverdueNonDelivery() public {
        uint256 id = _createFunded();
        FlowEscrow.Milestone[] memory ms = escrow.getMilestones(id);
        vm.warp(ms[2].dueDate + escrow.RECLAIM_GRACE() - 1);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.TooEarly.selector);
        escrow.reclaimOverdue(id, 2);
        vm.warp(ms[2].dueDate + escrow.RECLAIM_GRACE());
        uint256 before = usdc.balanceOf(client);
        vm.prank(client);
        escrow.reclaimOverdue(id, 2);
        assertEq(usdc.balanceOf(client) - before, 1_500e6);
        assertEq(escrow.available(id), 3_000e6);
    }

    function test_CannotReclaimAfterDelivery() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.prank(client);
        escrow.rejectDelivery(id, 0, 0);
        vm.warp(block.timestamp + 365 days);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.AlreadyDelivered.selector);
        escrow.reclaimOverdue(id, 0);
    }

    function test_CannotReclaimSubmitted() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.warp(block.timestamp + 365 days);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadMilestoneStatus.selector);
        escrow.reclaimOverdue(id, 0);
    }

    function test_ReclaimUnderfundedRefundsOnlyExcess() public {
        uint256 id = _create();
        vm.prank(client);
        escrow.fund(id, 1_500e6); // covers m0 fully, m1 partially
        vm.warp(block.timestamp + 365 days);
        uint256 before = usdc.balanceOf(client);
        vm.prank(client);
        escrow.reclaimOverdue(id, 2); // committed = 3000 > 1500 available => no refund
        assertEq(usdc.balanceOf(client), before);
        vm.prank(client);
        escrow.reclaimOverdue(id, 1); // committed = 1000 => refund 500
        assertEq(usdc.balanceOf(client) - before, 500e6);
        vm.prank(client);
        escrow.reclaimOverdue(id, 0); // committed = 0 => refund remaining 1000
        assertEq(usdc.balanceOf(client) - before, 1_500e6);
        assertEq(uint8(escrow.getProject(id).status), uint8(FlowEscrow.ProjectStatus.Cancelled));
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_CompletedWhenMixReleasedAndReclaimed() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.prank(client);
        escrow.approveMilestone(id, 0);
        _submit(id, 1);
        vm.prank(client);
        escrow.approveMilestone(id, 1);
        vm.warp(block.timestamp + 60 days);
        vm.prank(client);
        escrow.reclaimOverdue(id, 2);
        assertEq(uint8(escrow.getProject(id).status), uint8(FlowEscrow.ProjectStatus.Completed));
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    // ------------------------------------------------------------ cancel

    function test_CancelUnfundedOnly() public {
        uint256 id = _create();
        vm.prank(client);
        escrow.cancelUnfunded(id);
        assertEq(uint8(escrow.getProject(id).status), uint8(FlowEscrow.ProjectStatus.Cancelled));
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadStatus.selector);
        escrow.fund(id, 1);

        uint256 id2 = _createFunded();
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadStatus.selector);
        escrow.cancelUnfunded(id2);
    }

    // ------------------------------------------------------------ settlement

    function test_SettlementSignedByPayeeExecutedByPayer() public {
        uint256 id = _createFunded();
        _submit(id, 0);
        vm.prank(client);
        escrow.approveMilestone(id, 0); // 3500 left
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(studioPk, id, 2_000e6, 1_500e6, _nonce(id), deadline);
        uint256 cBefore = usdc.balanceOf(client);
        uint256 sBefore = usdc.balanceOf(studio);
        vm.prank(client);
        escrow.settle(id, 2_000e6, 1_500e6, deadline, sig);
        assertEq(usdc.balanceOf(client) - cBefore, 1_500e6);
        assertEq(usdc.balanceOf(studio) - sBefore, 2_000e6);
        assertEq(uint8(escrow.getProject(id).status), uint8(FlowEscrow.ProjectStatus.Settled));
        assertEq(usdc.balanceOf(address(escrow)), 0);
    }

    function test_SettlementReplayFails() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(studioPk, id, 0, 4_500e6, _nonce(id), deadline);
        vm.prank(client);
        escrow.settle(id, 0, 4_500e6, deadline, sig);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadStatus.selector);
        escrow.settle(id, 0, 4_500e6, deadline, sig);
    }

    function test_SettlementExpired() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(studioPk, id, 0, 4_500e6, _nonce(id), deadline);
        vm.warp(deadline + 1);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.Expired.selector);
        escrow.settle(id, 0, 4_500e6, deadline, sig);
    }

    function test_SettlementAmountsMustMatchSigned() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(studioPk, id, 1_000e6, 3_500e6, _nonce(id), deadline);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadSignature.selector);
        escrow.settle(id, 500e6, 4_000e6, deadline, sig);
    }

    function test_SettlementMustEqualEscrow() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(studioPk, id, 1_000e6, 1_000e6, _nonce(id), deadline);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.AmountMismatch.selector);
        escrow.settle(id, 1_000e6, 1_000e6, deadline, sig);
    }

    function test_SettlementOwnSignatureRejected() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(clientPk, id, 0, 4_500e6, _nonce(id), deadline);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadSignature.selector);
        escrow.settle(id, 0, 4_500e6, deadline, sig);
    }

    function test_SettlementStrangerRejected() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(studioPk, id, 0, 4_500e6, _nonce(id), deadline);
        vm.prank(stranger);
        vm.expectRevert(FlowEscrow.NotParty.selector);
        escrow.settle(id, 0, 4_500e6, deadline, sig);
    }

    function test_SettlementStaleAfterReleaseOrNonceBump() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 1 days;
        bytes memory sig = _sign(clientPk, id, 4_500e6, 0, _nonce(id), deadline);
        // Client bumps nonce: the old offer is dead.
        vm.prank(client);
        escrow.bumpSettlementNonce(id);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.BadSignature.selector);
        escrow.settle(id, 4_500e6, 0, deadline, sig);
        // A release changes the escrow amount: old amounts no longer add up.
        bytes memory sig2 = _sign(clientPk, id, 4_500e6, 0, _nonce(id), deadline);
        _submit(id, 0);
        vm.prank(client);
        escrow.approveMilestone(id, 0);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.AmountMismatch.selector);
        escrow.settle(id, 4_500e6, 0, deadline, sig2);
    }

    /// Regression (external review): an offer signed when escrow was 1000 must not come back to life
    /// after a release and a re-deposit restore escrow to 1000.
    function test_OldOfferDoesNotReviveWhenEscrowReturnsToSameAmount() public {
        uint256 id = _create();
        vm.prank(client);
        escrow.fund(id, 1_000e6);
        uint256 deadline = block.timestamp + 7 days;
        bytes memory oldSig = _sign(studioPk, id, 0, 1_000e6, _nonce(id), deadline);

        _submit(id, 0);
        vm.prank(client);
        escrow.approveMilestone(id, 0);
        vm.prank(client);
        escrow.fund(id, 1_000e6);
        assertEq(escrow.available(id), 1_000e6);

        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadSignature.selector);
        escrow.settle(id, 0, 1_000e6, deadline, oldSig);

        // A fresh offer for the current state still works.
        bytes memory newSig = _sign(studioPk, id, 0, 1_000e6, _nonce(id), deadline);
        vm.prank(client);
        escrow.settle(id, 0, 1_000e6, deadline, newSig);
        assertEq(uint8(escrow.getProject(id).status), uint8(FlowEscrow.ProjectStatus.Settled));
    }

    /// Every state change advances the nonce, including deliveries, rejections and reclaims.
    function test_EveryStateChangeInvalidatesOffers() public {
        uint256 id = _createFunded();
        uint256 deadline = block.timestamp + 60 days;
        uint256 n = _nonce(id);
        bytes memory sig = _sign(clientPk, id, 0, 4_500e6, n, deadline);

        _submit(id, 0);
        assertEq(_nonce(id), n + 1);
        vm.prank(studio);
        vm.expectRevert(FlowEscrow.BadSignature.selector);
        escrow.settle(id, 0, 4_500e6, deadline, sig);

        vm.prank(client);
        escrow.rejectDelivery(id, 0, keccak256("r"));
        assertEq(_nonce(id), n + 2);

        vm.warp(block.timestamp + 20 days + escrow.RECLAIM_GRACE());
        vm.prank(client);
        escrow.reclaimOverdue(id, 1);
        assertEq(_nonce(id), n + 3);
    }

    function test_SettlementSignatureBoundToContract() public {
        uint256 id = _createFunded();
        FlowEscrow other = new FlowEscrow(IERC20(address(usdc)));
        uint256 deadline = block.timestamp + 1 days;
        bytes32 digest = other.settlementDigest(id, 0, 4_500e6, _nonce(id), deadline);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(studioPk, digest);
        vm.prank(client);
        vm.expectRevert(FlowEscrow.BadSignature.selector);
        escrow.settle(id, 0, 4_500e6, deadline, abi.encodePacked(r, s, v));
    }

    // ------------------------------------------------------------ token accounting

    function test_RejectsFeeOnTransferToken() public {
        FeeToken fee = new FeeToken();
        FlowEscrow e = new FlowEscrow(IERC20(address(fee)));
        fee.mint(client, 10_000e6);
        uint128[] memory a = new uint128[](1);
        a[0] = 1_000e6;
        uint64[] memory d = new uint64[](1);
        d[0] = uint64(block.timestamp + 1 days);
        vm.startPrank(client);
        fee.approve(address(e), type(uint256).max);
        uint256 id = e.createProject(studio, 0, a, d, REVIEW);
        vm.expectRevert(FlowEscrow.TransferMismatch.selector);
        e.fund(id, 1_000e6);
        vm.stopPrank();
    }

    function testFuzz_FundReleaseConservation(uint96 f0, uint8 approveMask) public {
        uint256 id = _create();
        uint128 amt = uint128(bound(f0, 1, 4_500e6));
        vm.prank(client);
        escrow.fund(id, amt);
        uint256 paid;
        for (uint256 i; i < 3; ++i) {
            if (approveMask & (1 << i) == 0) continue;
            if (!escrow.isCovered(id, i)) continue;
            _submit(id, i);
            vm.prank(client);
            escrow.approveMilestone(id, i);
            paid += escrow.getMilestones(id)[i].amount;
        }
        FlowEscrow.Project memory p = escrow.getProject(id);
        assertEq(p.released, paid);
        assertEq(usdc.balanceOf(address(escrow)), uint256(p.funded) - p.released - p.refunded);
    }
}
