// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @title FlowSplitter
/// @notice Non-custodial one-shot revenue split. Pulls `amount` from the caller and sends each
///         recipient its basis-point share directly. The contract never holds a balance between calls.
/// @dev    Rounding: each share is floor(amount * bps / 10_000); the remainder (< number of recipients
///         in smallest units) is added to the first recipient. No owner, no stored templates.
contract FlowSplitter is ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint256 public constant MAX_RECIPIENTS = 25;
    uint16 public constant TOTAL_BPS = 10_000;

    IERC20 public immutable token;
    uint256 public splitCount;

    event SplitExecuted(
        uint256 indexed splitId, address indexed payer, uint256 amount, uint256 recipientCount, bytes32 refHash
    );
    event SplitPayment(uint256 indexed splitId, address indexed recipient, uint16 bps, uint256 amount);

    error InvalidParams();
    error ZeroAddress();
    error DuplicateRecipient();
    error BpsNotTotal();
    error ShareTooSmall();

    constructor(IERC20 token_) {
        if (address(token_) == address(0)) revert InvalidParams();
        token = token_;
    }

    /// @notice Preview shares exactly as `split` would pay them.
    function previewSplit(address[] calldata recipients, uint16[] calldata bps, uint256 amount)
        public
        pure
        returns (uint256[] memory shares)
    {
        uint256 n = recipients.length;
        if (n == 0 || n > MAX_RECIPIENTS || n != bps.length || amount == 0) revert InvalidParams();
        uint256 bpsSum;
        uint256 paid;
        shares = new uint256[](n);
        for (uint256 i; i < n; ++i) {
            address r = recipients[i];
            if (r == address(0)) revert ZeroAddress();
            if (bps[i] == 0) revert InvalidParams();
            for (uint256 j; j < i; ++j) {
                if (recipients[j] == r) revert DuplicateRecipient();
            }
            bpsSum += bps[i];
            uint256 s = (amount * bps[i]) / TOTAL_BPS;
            if (s == 0) revert ShareTooSmall();
            shares[i] = s;
            paid += s;
        }
        if (bpsSum != TOTAL_BPS) revert BpsNotTotal();
        shares[0] += amount - paid;
    }

    /// @notice Execute a split. Requires an ERC-20 approval of `amount` to this contract.
    function split(address[] calldata recipients, uint16[] calldata bps, uint256 amount, bytes32 refHash)
        external
        nonReentrant
        returns (uint256 splitId)
    {
        uint256[] memory shares = previewSplit(recipients, bps, amount);
        splitId = ++splitCount;
        emit SplitExecuted(splitId, msg.sender, amount, recipients.length, refHash);
        for (uint256 i; i < recipients.length; ++i) {
            emit SplitPayment(splitId, recipients[i], bps[i], shares[i]);
            token.safeTransferFrom(msg.sender, recipients[i], shares[i]);
        }
    }
}
