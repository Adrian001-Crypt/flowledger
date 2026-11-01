// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title FlowSchedule
/// @notice Pre-funded future payments. The payer deposits now; from `releaseAt` onwards anyone may
///         call `release`, which always pays the payee. Nothing executes automatically: a transaction
///         must be sent at or after `releaseAt`.
/// @dev    Cancellation is allowed only strictly before `releaseAt`. At `block.timestamp >= releaseAt`
///         the payment is irrevocably the payee's. No owner, no pause, no rescue.
contract FlowSchedule is ReentrancyGuard {
    using SafeERC20 for IERC20;

    enum Status {
        None,
        Scheduled, // funded; becomes claimable at releaseAt
        Paid,
        Cancelled
    }

    struct Payment {
        address payer;
        uint64 releaseAt;
        uint64 createdAt;
        address payee;
        Status status;
        uint128 amount;
        bytes32 memoHash;
    }

    uint64 public constant MAX_HORIZON = 5 * 365 days;

    IERC20 public immutable token;
    uint256 public paymentCount;
    mapping(uint256 => Payment) private _payments;

    event PaymentScheduled(
        uint256 indexed paymentId,
        address indexed payer,
        address indexed payee,
        uint256 amount,
        uint64 releaseAt,
        bytes32 memoHash
    );
    event PaymentReleased(uint256 indexed paymentId, address indexed payee, uint256 amount, address caller);
    event PaymentCancelled(uint256 indexed paymentId, address indexed payer, uint256 amount);

    error InvalidParams();
    error NotPayer();
    error BadStatus();
    error TooEarly();
    error TooLate();
    error TransferMismatch();

    constructor(IERC20 token_) {
        if (address(token_) == address(0)) revert InvalidParams();
        token = token_;
    }

    function schedule(address payee, uint128 amount, uint64 releaseAt, bytes32 memoHash)
        external
        nonReentrant
        returns (uint256 paymentId)
    {
        if (payee == address(0) || payee == msg.sender || amount == 0) revert InvalidParams();
        if (releaseAt <= block.timestamp || releaseAt > block.timestamp + MAX_HORIZON) revert InvalidParams();

        paymentId = ++paymentCount;
        _payments[paymentId] = Payment({
            payer: msg.sender,
            releaseAt: releaseAt,
            createdAt: uint64(block.timestamp),
            payee: payee,
            status: Status.Scheduled,
            amount: amount,
            memoHash: memoHash
        });

        uint256 beforeBal = token.balanceOf(address(this));
        token.safeTransferFrom(msg.sender, address(this), amount);
        if (token.balanceOf(address(this)) - beforeBal != amount) revert TransferMismatch();

        emit PaymentScheduled(paymentId, msg.sender, payee, amount, releaseAt, memoHash);
    }

    /// @notice Pay a due payment to its payee. Callable by anyone at or after releaseAt.
    function release(uint256 paymentId) external nonReentrant {
        Payment storage p = _payments[paymentId];
        if (p.status != Status.Scheduled) revert BadStatus();
        if (block.timestamp < p.releaseAt) revert TooEarly();
        p.status = Status.Paid;
        emit PaymentReleased(paymentId, p.payee, p.amount, msg.sender);
        token.safeTransfer(p.payee, p.amount);
    }

    /// @notice Payer cancels and is refunded. Only strictly before releaseAt.
    function cancel(uint256 paymentId) external nonReentrant {
        Payment storage p = _payments[paymentId];
        if (msg.sender != p.payer) revert NotPayer();
        if (p.status != Status.Scheduled) revert BadStatus();
        if (block.timestamp >= p.releaseAt) revert TooLate();
        p.status = Status.Cancelled;
        emit PaymentCancelled(paymentId, p.payer, p.amount);
        token.safeTransfer(p.payer, p.amount);
    }

    function getPayment(uint256 paymentId) external view returns (Payment memory) {
        return _payments[paymentId];
    }

    function isClaimable(uint256 paymentId) external view returns (bool) {
        Payment storage p = _payments[paymentId];
        return p.status == Status.Scheduled && block.timestamp >= p.releaseAt;
    }
}
