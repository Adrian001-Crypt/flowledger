// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {SignatureChecker} from "@openzeppelin/contracts/utils/cryptography/SignatureChecker.sol";

/// @title FlowEscrow
/// @notice Milestone escrow between one payer (client) and one payee (studio / freelancer),
///         denominated in a single ERC-20 (USDC on Arc via its 6-decimal ERC-20 interface).
/// @dev    No owner, no pause, no upgrade, no rescue. Funds can only leave to the project's
///         payer or payee, through the transitions documented in docs/contract-state-machines.md.
///         This is an unaudited hackathon draft.
contract FlowEscrow is ReentrancyGuard, EIP712 {
    using SafeERC20 for IERC20;

    enum ProjectStatus {
        None,
        Draft, // created, nothing funded; payer may cancel
        Active, // at least partially funded
        Completed, // every milestone released or cancelled, nothing left in escrow
        Cancelled, // cancelled before funding, or every milestone reclaimed
        Settled // closed by a mutually signed settlement
    }

    enum MilestoneStatus {
        Pending, // waiting for a delivery (or re-delivery after rejection)
        Submitted, // payee delivered; payer must approve or reject within the review period
        Released, // paid to payee
        Cancelled // reclaimed by payer after an overdue non-delivery, or closed by settlement
    }

    struct Project {
        address payer;
        uint64 reviewPeriod;
        uint64 createdAt;
        address payee;
        ProjectStatus status;
        uint32 milestoneCount;
        uint64 settlementNonce;
        uint128 total;
        uint128 funded;
        uint128 released;
        uint128 refunded;
        bytes32 metadataHash;
    }

    struct Milestone {
        uint128 amount;
        uint64 dueDate;
        uint64 submittedAt;
        MilestoneStatus status;
        bool everSubmitted;
        uint8 rejections;
        bytes32 deliveryHash;
    }

    uint256 public constant MAX_MILESTONES = 20;
    uint64 public constant MIN_REVIEW_PERIOD = 1 days;
    uint64 public constant MAX_REVIEW_PERIOD = 30 days;
    /// @notice Extra time after a milestone's due date before the payer may reclaim it (non-delivery only).
    uint64 public constant RECLAIM_GRACE = 7 days;

    bytes32 public constant SETTLEMENT_TYPEHASH = keccak256(
        "Settlement(uint256 projectId,uint256 payeeAmount,uint256 payerAmount,uint256 nonce,uint256 deadline)"
    );

    IERC20 public immutable token;
    uint256 public projectCount;

    mapping(uint256 => Project) private _projects;
    mapping(uint256 => mapping(uint256 => Milestone)) private _milestones;

    event ProjectCreated(
        uint256 indexed projectId,
        address indexed payer,
        address indexed payee,
        uint256 total,
        uint256 milestoneCount,
        uint64 reviewPeriod,
        bytes32 metadataHash
    );
    event MilestonesDefined(uint256 indexed projectId, uint128[] amounts, uint64[] dueDates);
    event ProjectFunded(uint256 indexed projectId, address indexed from, uint256 amount, uint256 totalFunded);
    event ProjectCancelled(uint256 indexed projectId);
    event DeliverySubmitted(uint256 indexed projectId, uint256 indexed milestoneIndex, bytes32 deliveryHash);
    event DeliveryRejected(uint256 indexed projectId, uint256 indexed milestoneIndex, bytes32 reasonHash);
    event MilestoneReleased(
        uint256 indexed projectId, uint256 indexed milestoneIndex, address indexed payee, uint256 amount, bool byTimeout
    );
    event MilestoneReclaimed(uint256 indexed projectId, uint256 indexed milestoneIndex, uint256 refunded);
    event ProjectSettled(uint256 indexed projectId, uint256 payeeAmount, uint256 payerAmount, uint256 nonce);
    event SettlementNonceBumped(uint256 indexed projectId, uint256 newNonce);
    event ProjectCompleted(uint256 indexed projectId);

    error InvalidParams();
    error NotPayer();
    error NotPayee();
    error NotParty();
    error BadStatus();
    error BadMilestoneStatus();
    error Overfunded();
    error NotCovered();
    error TooEarly();
    error AlreadyDelivered();
    error AmountMismatch();
    error Expired();
    error BadSignature();
    error TransferMismatch();

    constructor(IERC20 token_) EIP712("FlowLedger Escrow", "1") {
        if (address(token_) == address(0)) revert InvalidParams();
        token = token_;
    }

    // ----------------------------------------------------------------- payer actions

    /// @notice Create a project. The caller becomes the payer. Payee and amounts are immutable afterwards.
    function createProject(
        address payee,
        bytes32 metadataHash,
        uint128[] calldata amounts,
        uint64[] calldata dueDates,
        uint64 reviewPeriod
    ) external returns (uint256 projectId) {
        uint256 n = amounts.length;
        if (payee == address(0) || payee == msg.sender) revert InvalidParams();
        if (n == 0 || n > MAX_MILESTONES || n != dueDates.length) revert InvalidParams();
        if (reviewPeriod < MIN_REVIEW_PERIOD || reviewPeriod > MAX_REVIEW_PERIOD) revert InvalidParams();

        projectId = ++projectCount;
        uint128 total;
        for (uint256 i; i < n; ++i) {
            if (amounts[i] == 0 || dueDates[i] <= block.timestamp) revert InvalidParams();
            total += amounts[i];
            _milestones[projectId][i] = Milestone({
                amount: amounts[i],
                dueDate: dueDates[i],
                submittedAt: 0,
                status: MilestoneStatus.Pending,
                everSubmitted: false,
                rejections: 0,
                deliveryHash: bytes32(0)
            });
        }

        _projects[projectId] = Project({
            payer: msg.sender,
            reviewPeriod: reviewPeriod,
            createdAt: uint64(block.timestamp),
            payee: payee,
            status: ProjectStatus.Draft,
            milestoneCount: uint32(n),
            settlementNonce: 0,
            total: total,
            funded: 0,
            released: 0,
            refunded: 0,
            metadataHash: metadataHash
        });

        emit ProjectCreated(projectId, msg.sender, payee, total, n, reviewPeriod, metadataHash);
        emit MilestonesDefined(projectId, amounts, dueDates);
    }

    /// @notice Deposit USDC. Partial funding is allowed; escrow never exceeds the unpaid milestone total.
    ///         Requires a prior ERC-20 approval of at least `amount`.
    function fund(uint256 projectId, uint128 amount) external nonReentrant {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payer) revert NotPayer();
        if (p.status != ProjectStatus.Draft && p.status != ProjectStatus.Active) revert BadStatus();
        if (amount == 0) revert InvalidParams();
        // Escrow may never exceed what the still-unpaid milestones need (cancelled milestones shrink the cap).
        if (_available(p) + amount > _activeTotal(projectId, p.milestoneCount)) revert Overfunded();

        p.funded += amount;
        p.status = ProjectStatus.Active;
        _invalidateOffers(p);

        uint256 beforeBal = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) - beforeBal != amount) revert TransferMismatch();

        emit ProjectFunded(projectId, msg.sender, amount, p.funded);
    }

    /// @notice Cancel a project that has received no funds.
    function cancelUnfunded(uint256 projectId) external {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payer) revert NotPayer();
        if (p.status != ProjectStatus.Draft) revert BadStatus();
        p.status = ProjectStatus.Cancelled;
        emit ProjectCancelled(projectId);
    }

    /// @notice Approve a submitted delivery and release that milestone to the payee.
    function approveMilestone(uint256 projectId, uint256 index) external nonReentrant {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payer) revert NotPayer();
        _release(projectId, p, index, false);
    }

    /// @notice Reject a submitted delivery. The milestone returns to Pending; the payee may resubmit.
    ///         A milestone that was ever submitted can no longer be reclaimed unilaterally.
    function rejectDelivery(uint256 projectId, uint256 index, bytes32 reasonHash) external {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payer) revert NotPayer();
        if (p.status != ProjectStatus.Active) revert BadStatus();
        if (index >= p.milestoneCount) revert InvalidParams();
        Milestone storage m = _milestones[projectId][index];
        if (m.status != MilestoneStatus.Submitted) revert BadMilestoneStatus();
        if (block.timestamp >= uint256(m.submittedAt) + p.reviewPeriod) revert Expired();
        m.status = MilestoneStatus.Pending;
        m.submittedAt = 0;
        _invalidateOffers(p);
        unchecked {
            if (m.rejections < type(uint8).max) m.rejections++;
        }
        emit DeliveryRejected(projectId, index, reasonHash);
    }

    /// @notice Reclaim a milestone the payee never delivered, after `dueDate + RECLAIM_GRACE`.
    ///         The milestone is cancelled and any escrow no longer needed by remaining milestones is refunded.
    function reclaimOverdue(uint256 projectId, uint256 index) external nonReentrant {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payer) revert NotPayer();
        if (p.status != ProjectStatus.Active) revert BadStatus();
        if (index >= p.milestoneCount) revert InvalidParams();
        Milestone storage m = _milestones[projectId][index];
        if (m.status != MilestoneStatus.Pending) revert BadMilestoneStatus();
        if (m.everSubmitted) revert AlreadyDelivered();
        if (block.timestamp < uint256(m.dueDate) + RECLAIM_GRACE) revert TooEarly();

        m.status = MilestoneStatus.Cancelled;
        _invalidateOffers(p);

        uint256 avail = _available(p);
        uint256 committed = _activeTotal(projectId, p.milestoneCount);
        uint256 refund = avail > committed ? avail - committed : 0;
        p.refunded += uint128(refund);
        _refreshStatus(projectId, p);

        emit MilestoneReclaimed(projectId, index, refund);
        if (refund > 0) token.safeTransfer(p.payer, refund);
    }

    // ----------------------------------------------------------------- payee actions

    /// @notice Submit a delivery reference (hash of off-chain notes/links) for a funded milestone.
    function submitDelivery(uint256 projectId, uint256 index, bytes32 deliveryHash) external {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payee) revert NotPayee();
        if (p.status != ProjectStatus.Active) revert BadStatus();
        if (index >= p.milestoneCount || deliveryHash == bytes32(0)) revert InvalidParams();
        Milestone storage m = _milestones[projectId][index];
        if (m.status != MilestoneStatus.Pending) revert BadMilestoneStatus();
        if (!_isCovered(projectId, p, index)) revert NotCovered();

        m.status = MilestoneStatus.Submitted;
        m.submittedAt = uint64(block.timestamp);
        m.everSubmitted = true;
        m.deliveryHash = deliveryHash;
        _invalidateOffers(p);
        emit DeliverySubmitted(projectId, index, deliveryHash);
    }

    /// @notice If the payer neither approves nor rejects within `reviewPeriod`, the payee may release.
    function releaseAfterReview(uint256 projectId, uint256 index) external nonReentrant {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payee) revert NotPayee();
        if (index >= p.milestoneCount) revert InvalidParams();
        Milestone storage m = _milestones[projectId][index];
        if (m.status == MilestoneStatus.Submitted && block.timestamp < uint256(m.submittedAt) + p.reviewPeriod) {
            revert TooEarly();
        }
        _release(projectId, p, index, true);
    }

    // ----------------------------------------------------------------- mutual settlement

    /// @notice Close an active project with a split both parties agreed to. The caller is one party;
    ///         `signature` must be the other party's EIP-712 signature over the exact amounts.
    ///         `payeeAmount + payerAmount` must equal the escrow currently held for this project.
    ///         An offer is bound to the project state it was signed against: every fund, delivery,
    ///         rejection, release or reclaim advances `settlementNonce`, so an older offer can never
    ///         become valid again, even if the escrow later returns to the same amount.
    ///         This is a negotiated settlement, not arbitration.
    function settle(
        uint256 projectId,
        uint256 payeeAmount,
        uint256 payerAmount,
        uint256 deadline,
        bytes calldata signature
    ) external nonReentrant {
        Project storage p = _projects[projectId];
        address counterparty;
        if (msg.sender == p.payer) counterparty = p.payee;
        else if (msg.sender == p.payee) counterparty = p.payer;
        else revert NotParty();
        if (p.status != ProjectStatus.Active) revert BadStatus();
        if (block.timestamp > deadline) revert Expired();
        if (payeeAmount + payerAmount != _available(p)) revert AmountMismatch();

        uint256 nonce = p.settlementNonce;
        bytes32 digest = settlementDigest(projectId, payeeAmount, payerAmount, nonce, deadline);
        if (!SignatureChecker.isValidSignatureNow(counterparty, digest, signature)) revert BadSignature();

        p.settlementNonce = uint64(nonce + 1);
        uint256 n = p.milestoneCount;
        for (uint256 i; i < n; ++i) {
            Milestone storage m = _milestones[projectId][i];
            if (m.status == MilestoneStatus.Pending || m.status == MilestoneStatus.Submitted) {
                m.status = MilestoneStatus.Cancelled;
            }
        }
        p.released += uint128(payeeAmount);
        p.refunded += uint128(payerAmount);
        p.status = ProjectStatus.Settled;

        emit ProjectSettled(projectId, payeeAmount, payerAmount, nonce);
        if (payeeAmount > 0) token.safeTransfer(p.payee, payeeAmount);
        if (payerAmount > 0) token.safeTransfer(p.payer, payerAmount);
    }

    /// @notice Invalidate any outstanding settlement signatures for this project.
    function bumpSettlementNonce(uint256 projectId) external {
        Project storage p = _projects[projectId];
        if (msg.sender != p.payer && msg.sender != p.payee) revert NotParty();
        if (p.status != ProjectStatus.Active) revert BadStatus();
        p.settlementNonce += 1;
        emit SettlementNonceBumped(projectId, p.settlementNonce);
    }

    function settlementDigest(
        uint256 projectId,
        uint256 payeeAmount,
        uint256 payerAmount,
        uint256 nonce,
        uint256 deadline
    ) public view returns (bytes32) {
        return _hashTypedDataV4(
            keccak256(abi.encode(SETTLEMENT_TYPEHASH, projectId, payeeAmount, payerAmount, nonce, deadline))
        );
    }

    // ----------------------------------------------------------------- views

    function getProject(uint256 projectId) external view returns (Project memory) {
        return _projects[projectId];
    }

    function getMilestones(uint256 projectId) external view returns (Milestone[] memory list) {
        uint256 n = _projects[projectId].milestoneCount;
        list = new Milestone[](n);
        for (uint256 i; i < n; ++i) {
            list[i] = _milestones[projectId][i];
        }
    }

    /// @notice Escrow currently held for a project: funded - released - refunded.
    function available(uint256 projectId) external view returns (uint256) {
        return _available(_projects[projectId]);
    }

    /// @notice True if escrow covers this milestone and every unpaid milestone before it.
    function isCovered(uint256 projectId, uint256 index) external view returns (bool) {
        Project storage p = _projects[projectId];
        if (index >= p.milestoneCount) return false;
        return _isCovered(projectId, p, index);
    }

    function domainSeparator() external view returns (bytes32) {
        return _domainSeparatorV4();
    }

    // ----------------------------------------------------------------- internal

    function _release(uint256 projectId, Project storage p, uint256 index, bool byTimeout) private {
        if (p.status != ProjectStatus.Active) revert BadStatus();
        if (index >= p.milestoneCount) revert InvalidParams();
        Milestone storage m = _milestones[projectId][index];
        if (m.status != MilestoneStatus.Submitted) revert BadMilestoneStatus();
        uint128 amount = m.amount;
        // Invariant: escrow >= sum of submitted milestones (enforced at submit time). Defensive check.
        if (_available(p) < amount) revert NotCovered();

        m.status = MilestoneStatus.Released;
        p.released += amount;
        _invalidateOffers(p);
        _refreshStatus(projectId, p);

        emit MilestoneReleased(projectId, index, p.payee, amount, byTimeout);
        token.safeTransfer(p.payee, amount);
    }

    /// @dev Any change to escrow or milestone state invalidates outstanding settlement offers.
    function _invalidateOffers(Project storage p) private {
        p.settlementNonce += 1;
    }

    function _available(Project storage p) private view returns (uint256) {
        return uint256(p.funded) - p.released - p.refunded;
    }

    /// @dev Sum of amounts of milestones still awaiting payment (Pending or Submitted).
    function _activeTotal(uint256 projectId, uint256 n) private view returns (uint256 sum) {
        for (uint256 i; i < n; ++i) {
            Milestone storage m = _milestones[projectId][i];
            if (m.status == MilestoneStatus.Pending || m.status == MilestoneStatus.Submitted) sum += m.amount;
        }
    }

    /// @dev Escrow is applied to unpaid milestones in index order.
    function _isCovered(uint256 projectId, Project storage p, uint256 index) private view returns (bool) {
        uint256 need;
        for (uint256 i; i <= index; ++i) {
            Milestone storage m = _milestones[projectId][i];
            if (m.status == MilestoneStatus.Pending || m.status == MilestoneStatus.Submitted) need += m.amount;
        }
        return _available(p) >= need;
    }

    function _refreshStatus(uint256 projectId, Project storage p) private {
        uint256 n = p.milestoneCount;
        bool anyReleased;
        for (uint256 i; i < n; ++i) {
            MilestoneStatus s = _milestones[projectId][i].status;
            if (s == MilestoneStatus.Pending || s == MilestoneStatus.Submitted) return;
            if (s == MilestoneStatus.Released) anyReleased = true;
        }
        // No unpaid milestones remain. By construction escrow is fully distributed at this point.
        if (anyReleased) {
            p.status = ProjectStatus.Completed;
            emit ProjectCompleted(projectId);
        } else {
            p.status = ProjectStatus.Cancelled;
            emit ProjectCancelled(projectId);
        }
    }
}
