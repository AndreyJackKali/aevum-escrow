// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ITUSD8} from "./interfaces/ITUSD8.sol";

/// @title AevumEscrow
/// @notice Gasless programmable tUSD8 milestone escrow and AI-agent settlement hub on QDay Aevum (Chain 44005).
/// @dev Strictly Shanghai-EVM compatible (no TSTORE/TLOAD/MCOPY/blob opcodes).
///      Supports three funding rails:
///        1. Standard ERC-20 `approve` + `createAndFund`
///        2. Single-tx EIP-2612 `createAndFundWithPermit` (front-run safe)
///        3. Zero-gas EIP-3009 `createAndFundWithAuthorization` via tUSD8 `receiveWithAuthorization`
///           with deterministic deal-parameter-bound nonces so relayers cannot tamper with terms.
///      Safety invariant: `pauseNewDeals(true)` ONLY pauses new escrow creation. Existing escrows
///      can ALWAYS be released, disputed, resolved, or refunded past deadline — funds can never be trapped.
contract AevumEscrow {
    // -------------------------------------------------------------------------
    // Constants
    // -------------------------------------------------------------------------

    uint16 public constant BPS_DENOMINATOR = 10_000;
    uint16 public constant MAX_ARBITER_FEE_BPS = 250; // 2.50% hard cap
    uint8 public constant MAX_MILESTONES = 20;
    uint64 public constant ARBITER_GRACE_PERIOD = 7 days;
    uint256 public constant MIN_DEAL_CEILING = 1_000_000; // 1.000000 tUSD8

    uint256 private constant _NOT_ENTERED = 1;
    uint256 private constant _ENTERED = 2;

    // -------------------------------------------------------------------------
    // Types
    // -------------------------------------------------------------------------

    enum DealStatus {
        None,
        Active,
        Completed,
        Disputed,
        Resolved,
        Refunded
    }

    enum FundingMode {
        Standard,
        Permit2612,
        Auth3009
    }

    struct MilestoneInput {
        bytes32 descriptionHash;
        uint128 amount;
    }

    struct Milestone {
        bytes32 descriptionHash;
        uint128 amount;
        bool released;
    }

    struct DealParams {
        bytes32 dealSalt;
        address recipient;
        address arbiter;
        uint64 deadline;
        uint16 arbiterFeeBps;
        MilestoneInput[] milestones;
    }

    struct PermitData {
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    struct AuthData {
        address payer;
        uint256 validAfter;
        uint256 validBefore;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    struct Deal {
        address payer;
        address recipient;
        address arbiter;
        uint64 createdAt;
        uint64 deadline;
        uint16 arbiterFeeBps;
        DealStatus status;
        FundingMode fundingMode;
        uint128 totalAmount;
        uint128 releasedAmount;
        bytes32 dealSalt;
        bytes32 disputeReasonHash;
    }

    // -------------------------------------------------------------------------
    // Storage
    // -------------------------------------------------------------------------

    ITUSD8 public immutable token;

    address public owner;
    address public pendingOwner;
    bool public newDealsPaused;
    uint256 public maxDealAmount;
    uint256 public nextDealId = 1;
    uint256 public totalLocked;

    uint256 private _reentrancyStatus = _NOT_ENTERED;

    mapping(uint256 dealId => Deal) private _deals;
    mapping(uint256 dealId => Milestone[]) private _milestones;
    mapping(bytes32 saltKey => bool used) public usedDealSalts;

    // -------------------------------------------------------------------------
    // Events
    // -------------------------------------------------------------------------

    event DealCreated(
        uint256 indexed dealId,
        address indexed payer,
        address indexed recipient,
        address arbiter,
        uint128 totalAmount,
        uint64 deadline,
        uint16 arbiterFeeBps,
        uint8 milestoneCount,
        FundingMode fundingMode,
        bytes32 dealSalt
    );

    event MilestoneReleased(
        uint256 indexed dealId,
        uint256 indexed milestoneIndex,
        address indexed recipient,
        uint128 amount,
        uint128 remainingAfter
    );

    event DealCompleted(uint256 indexed dealId, address indexed recipient, uint128 totalReleased);

    event DisputeRaised(
        uint256 indexed dealId,
        address indexed raisedBy,
        bytes32 reasonHash
    );

    event DisputeResolved(
        uint256 indexed dealId,
        address indexed arbiter,
        uint16 recipientBps,
        uint128 recipientPayout,
        uint128 payerRefund,
        uint128 arbiterFee
    );

    event ExpiredRefundClaimed(
        uint256 indexed dealId,
        address indexed payer,
        address indexed triggeredBy,
        uint128 refundedAmount
    );

    event NewDealsPauseUpdated(bool paused, address indexed updatedBy);
    event MaxDealAmountUpdated(uint256 oldMax, uint256 newMax);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event StrayTokensRecovered(address indexed token, address indexed to, uint256 amount);

    // -------------------------------------------------------------------------
    // Custom Errors
    // -------------------------------------------------------------------------

    error ZeroAddress();
    error InvalidTokenContract();
    error Unauthorized();
    error ReentrancyDetected();
    error NewDealsArePaused();
    error InvalidParticipants();
    error InvalidDeadline(uint64 deadline, uint256 currentTimestamp);
    error ArbiterFeeTooHigh(uint16 feeBps, uint16 maxFeeBps);
    error InvalidMilestoneCount(uint256 count);
    error ZeroMilestoneAmount(uint256 index);
    error DealAmountExceedsCeiling(uint256 amount, uint256 maxAllowed);
    error DealAmountOverflow();
    error DealSaltAlreadyUsed(bytes32 saltKey);
    error DealNotFound(uint256 dealId);
    error InvalidDealStatus(uint256 dealId, DealStatus current, DealStatus expected);
    error MilestoneOutOfBounds(uint256 dealId, uint256 index);
    error MilestoneAlreadyReleased(uint256 dealId, uint256 index);
    error InvalidSplitBps(uint16 recipientBps);
    error DeadlineNotReached(uint64 unlockTime, uint256 currentTimestamp);
    error NoRemainingBalance(uint256 dealId);
    error CeilingTooLow(uint256 provided, uint256 minimum);
    error InsufficientStrayBalance(uint256 requested, uint256 available);
    error TokenTransferFailed();
    error UnexpectedBalanceDelta(uint256 expected, uint256 actual);

    // -------------------------------------------------------------------------
    // Modifiers
    // -------------------------------------------------------------------------

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier nonReentrant() {
        if (_reentrancyStatus == _ENTERED) revert ReentrancyDetected();
        _reentrancyStatus = _ENTERED;
        _;
        _reentrancyStatus = _NOT_ENTERED;
    }

    modifier whenNewDealsNotPaused() {
        if (newDealsPaused) revert NewDealsArePaused();
        _;
    }

    // -------------------------------------------------------------------------
    // Constructor
    // -------------------------------------------------------------------------

    constructor(address token_, address initialOwner_, uint256 maxDealAmount_) {
        if (token_ == address(0) || initialOwner_ == address(0)) revert ZeroAddress();
        if (token_.code.length == 0) revert InvalidTokenContract();
        if (maxDealAmount_ < MIN_DEAL_CEILING) {
            revert CeilingTooLow(maxDealAmount_, MIN_DEAL_CEILING);
        }

        token = ITUSD8(token_);
        owner = initialOwner_;
        maxDealAmount = maxDealAmount_;

        emit OwnershipTransferred(address(0), initialOwner_);
        emit MaxDealAmountUpdated(0, maxDealAmount_);
    }

    // -------------------------------------------------------------------------
    // Deal Creation (3 Funding Rails)
    // -------------------------------------------------------------------------

    /// @notice Create and fund a milestone escrow using standard ERC-20 approval (`transferFrom`).
    function createAndFund(DealParams calldata params)
        external
        nonReentrant
        whenNewDealsNotPaused
        returns (uint256 dealId)
    {
        uint128 totalAmount;
        (dealId, totalAmount) = _createDeal(msg.sender, params, FundingMode.Standard);
        _pullViaTransferFrom(msg.sender, totalAmount);
    }

    /// @notice Create and fund a milestone escrow in 1 transaction using EIP-2612 `permit`.
    /// @dev `permit` is wrapped in try/catch to neutralize front-running griefing; `transferFrom`
    ///      still enforces exact allowance and balance transfer.
    function createAndFundWithPermit(DealParams calldata params, PermitData calldata permitData)
        external
        nonReentrant
        whenNewDealsNotPaused
        returns (uint256 dealId)
    {
        uint128 totalAmount;
        (dealId, totalAmount) = _createDeal(msg.sender, params, FundingMode.Permit2612);

        // slither-disable-next-line unused-return
        try token.permit(
            msg.sender,
            address(this),
            totalAmount,
            permitData.deadline,
            permitData.v,
            permitData.r,
            permitData.s
        ) {} catch {}

        _pullViaTransferFrom(msg.sender, totalAmount);
    }

    /// @notice Create and fund a milestone escrow with ZERO native gas for the payer via EIP-3009
    ///         `receiveWithAuthorization`. Any relayer can submit the transaction.
    /// @dev The EIP-3009 nonce is deterministically bound to this contract, chainId, payer,
    ///      recipient, arbiter, deadline, arbiterFeeBps, dealSalt, and the exact milestones hash.
    ///      A relayer cannot alter any deal term without invalidating the payer's EIP-712 signature.
    function createAndFundWithAuthorization(DealParams calldata params, AuthData calldata auth)
        external
        nonReentrant
        whenNewDealsNotPaused
        returns (uint256 dealId)
    {
        if (auth.payer == address(0)) revert ZeroAddress();

        uint128 totalAmount;
        (dealId, totalAmount) = _createDeal(auth.payer, params, FundingMode.Auth3009);

        bytes32 nonce = authorizationNonce(
            params.dealSalt,
            auth.payer,
            params.recipient,
            params.arbiter,
            params.deadline,
            params.arbiterFeeBps,
            hashMilestones(params.milestones)
        );

        uint256 balBefore = token.balanceOf(address(this));
        token.receiveWithAuthorization(
            auth.payer,
            address(this),
            totalAmount,
            auth.validAfter,
            auth.validBefore,
            nonce,
            auth.v,
            auth.r,
            auth.s
        );
        uint256 received = token.balanceOf(address(this)) - balBefore;
        if (received != totalAmount) revert UnexpectedBalanceDelta(totalAmount, received);
    }

    // -------------------------------------------------------------------------
    // Milestone Settlement (NEVER Blocked by Circuit Breaker)
    // -------------------------------------------------------------------------

    /// @notice Release a single milestone payout to the deal's recipient. Callable only by payer.
    function releaseMilestone(uint256 dealId, uint256 milestoneIndex) external nonReentrant {
        Deal storage deal = _requireDeal(dealId);
        if (msg.sender != deal.payer) revert Unauthorized();
        if (deal.status != DealStatus.Active) {
            revert InvalidDealStatus(dealId, deal.status, DealStatus.Active);
        }

        uint128 amount = _markMilestoneReleased(dealId, deal, milestoneIndex);
        totalLocked -= amount;
        _safeTransfer(address(token), deal.recipient, amount);

        if (deal.releasedAmount == deal.totalAmount) {
            deal.status = DealStatus.Completed;
            emit DealCompleted(dealId, deal.recipient, deal.totalAmount);
        }
    }

    /// @notice Release multiple specified milestones in a single transaction. Callable only by payer.
    function releaseMilestones(uint256 dealId, uint256[] calldata indices) external nonReentrant {
        Deal storage deal = _requireDeal(dealId);
        if (msg.sender != deal.payer) revert Unauthorized();
        if (deal.status != DealStatus.Active) {
            revert InvalidDealStatus(dealId, deal.status, DealStatus.Active);
        }
        if (indices.length == 0) revert InvalidMilestoneCount(0);

        uint128 payout = 0;
        for (uint256 i = 0; i < indices.length; ++i) {
            payout += _markMilestoneReleased(dealId, deal, indices[i]);
        }

        totalLocked -= payout;
        _safeTransfer(address(token), deal.recipient, payout);

        if (deal.releasedAmount == deal.totalAmount) {
            deal.status = DealStatus.Completed;
            emit DealCompleted(dealId, deal.recipient, deal.totalAmount);
        }
    }

    /// @notice Release all remaining unreleased milestones in one transaction. Callable only by payer.
    function releaseAllRemaining(uint256 dealId) external nonReentrant {
        Deal storage deal = _requireDeal(dealId);
        if (msg.sender != deal.payer) revert Unauthorized();
        if (deal.status != DealStatus.Active) {
            revert InvalidDealStatus(dealId, deal.status, DealStatus.Active);
        }

        Milestone[] storage list = _milestones[dealId];
        uint128 payout = 0;
        uint256 len = list.length;
        for (uint256 i = 0; i < len; ++i) {
            if (!list[i].released) {
                payout += _markMilestoneReleased(dealId, deal, i);
            }
        }
        if (payout == 0) revert NoRemainingBalance(dealId);

        totalLocked -= payout;
        deal.status = DealStatus.Completed;

        _safeTransfer(address(token), deal.recipient, payout);
        emit DealCompleted(dealId, deal.recipient, deal.totalAmount);
    }

    // -------------------------------------------------------------------------
    // Dispute & Arbiter Resolution (NEVER Blocked by Circuit Breaker)
    // -------------------------------------------------------------------------

    /// @notice Freeze remaining unreleased funds for arbitration. Callable by payer or recipient.
    function raiseDispute(uint256 dealId, bytes32 reasonHash) external nonReentrant {
        Deal storage deal = _requireDeal(dealId);
        if (msg.sender != deal.payer && msg.sender != deal.recipient) revert Unauthorized();
        if (deal.status != DealStatus.Active) {
            revert InvalidDealStatus(dealId, deal.status, DealStatus.Active);
        }
        if (deal.totalAmount == deal.releasedAmount) revert NoRemainingBalance(dealId);

        deal.status = DealStatus.Disputed;
        deal.disputeReasonHash = reasonHash;

        emit DisputeRaised(dealId, msg.sender, reasonHash);
    }

    /// @notice Resolve a disputed deal by splitting remaining locked funds using `recipientBps`
    ///         (0..10000) after deducting the pre-agreed arbiter fee (capped at <= 2.50%).
    function resolveDispute(uint256 dealId, uint16 recipientBps) external nonReentrant {
        Deal storage deal = _requireDeal(dealId);
        if (msg.sender != deal.arbiter) revert Unauthorized();
        if (deal.status != DealStatus.Disputed) {
            revert InvalidDealStatus(dealId, deal.status, DealStatus.Disputed);
        }
        if (recipientBps > BPS_DENOMINATOR) revert InvalidSplitBps(recipientBps);

        uint128 remaining = deal.totalAmount - deal.releasedAmount;
        if (remaining == 0) revert NoRemainingBalance(dealId);

        uint128 arbiterFee = uint128((uint256(remaining) * uint256(deal.arbiterFeeBps)) / BPS_DENOMINATOR);
        uint128 distributable = remaining - arbiterFee;
        uint128 recipientPayout = uint128((uint256(distributable) * uint256(recipientBps)) / BPS_DENOMINATOR);
        uint128 payerRefund = distributable - recipientPayout;

        deal.status = DealStatus.Resolved;
        deal.releasedAmount = deal.totalAmount;
        totalLocked -= remaining;

        if (arbiterFee > 0) {
            _safeTransfer(address(token), deal.arbiter, arbiterFee);
        }
        if (recipientPayout > 0) {
            _safeTransfer(address(token), deal.recipient, recipientPayout);
        }
        if (payerRefund > 0) {
            _safeTransfer(address(token), deal.payer, payerRefund);
        }

        emit DisputeResolved(dealId, msg.sender, recipientBps, recipientPayout, payerRefund, arbiterFee);
    }

    // -------------------------------------------------------------------------
    // Automatic Deadline Refund (NEVER Blocked by Circuit Breaker)
    // -------------------------------------------------------------------------

    /// @notice Refund remaining unreleased funds strictly to `deal.payer` after expiration.
    /// @dev Active deals become refundable right after `deal.deadline`.
    ///      Disputed deals also have a failsafe refund after `deal.deadline + ARBITER_GRACE_PERIOD`
    ///      so an unresponsive arbiter can NEVER permanently lock funds.
    function claimExpiredRefund(uint256 dealId) external nonReentrant {
        Deal storage deal = _requireDeal(dealId);

        if (deal.status == DealStatus.Active) {
            if (block.timestamp <= deal.deadline) {
                revert DeadlineNotReached(deal.deadline, block.timestamp);
            }
        } else if (deal.status == DealStatus.Disputed) {
            uint64 failsafeTime = deal.deadline + ARBITER_GRACE_PERIOD;
            if (block.timestamp <= failsafeTime) {
                revert DeadlineNotReached(failsafeTime, block.timestamp);
            }
        } else {
            revert InvalidDealStatus(dealId, deal.status, DealStatus.Active);
        }

        uint128 remaining = deal.totalAmount - deal.releasedAmount;
        if (remaining == 0) revert NoRemainingBalance(dealId);

        deal.status = DealStatus.Refunded;
        deal.releasedAmount = deal.totalAmount;
        totalLocked -= remaining;

        _safeTransfer(address(token), deal.payer, remaining);

        emit ExpiredRefundClaimed(dealId, deal.payer, msg.sender, remaining);
    }

    // -------------------------------------------------------------------------
    // Safety, Trust & Protocol Controls
    // -------------------------------------------------------------------------

    /// @notice Emergency circuit breaker: halts NEW deal creation only.
    ///         Existing escrows remain 100% settleable, disputable, and refundable.
    function pauseNewDeals(bool paused) external onlyOwner {
        newDealsPaused = paused;
        emit NewDealsPauseUpdated(paused, msg.sender);
    }

    /// @notice Adjust the per-deal tUSD8 spending ceiling.
    function setMaxDealAmount(uint256 newMaxDealAmount) external onlyOwner {
        if (newMaxDealAmount < MIN_DEAL_CEILING) {
            revert CeilingTooLow(newMaxDealAmount, MIN_DEAL_CEILING);
        }
        uint256 oldMax = maxDealAmount;
        maxDealAmount = newMaxDealAmount;
        emit MaxDealAmountUpdated(oldMax, newMaxDealAmount);
    }

    /// @notice Recover accidentally sent tokens while strictly protecting `totalLocked` escrow liabilities.
    function recoverStrayTokens(address tokenAddress, address to, uint256 amount)
        external
        onlyOwner
        nonReentrant
    {
        if (tokenAddress == address(0) || to == address(0)) revert ZeroAddress();
        uint256 bal = ITUSD8(tokenAddress).balanceOf(address(this));
        uint256 available = tokenAddress == address(token)
            ? (bal > totalLocked ? bal - totalLocked : 0)
            : bal;
        if (amount == 0 || amount > available) {
            revert InsufficientStrayBalance(amount, available);
        }
        _safeTransfer(tokenAddress, to, amount);
        emit StrayTokensRecovered(tokenAddress, to, amount);
    }

    /// @notice Two-step ownership handover (prevents accidental transfer to a wrong address).
    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        if (msg.sender != pendingOwner) revert Unauthorized();
        address previousOwner = owner;
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnershipTransferred(previousOwner, owner);
    }

    // -------------------------------------------------------------------------
    // Pure / View Helpers
    // -------------------------------------------------------------------------

    /// @notice Canonical hash of a deal's milestone schedule.
    function hashMilestones(MilestoneInput[] calldata milestones) public pure returns (bytes32) {
        bytes32 acc = bytes32(0);
        uint256 len = milestones.length;
        for (uint256 i = 0; i < len; ++i) {
            acc = keccak256(abi.encode(acc, milestones[i].descriptionHash, milestones[i].amount));
        }
        return keccak256(abi.encode(len, acc));
    }

    /// @notice Deterministic EIP-3009 nonce binding all deal terms to this contract and chain.
    function authorizationNonce(
        bytes32 dealSalt,
        address payer,
        address recipient,
        address arbiter,
        uint64 deadline,
        uint16 arbiterFeeBps,
        bytes32 milestonesHash_
    ) public view returns (bytes32) {
        return keccak256(
            abi.encode(
                address(this),
                block.chainid,
                dealSalt,
                payer,
                recipient,
                arbiter,
                deadline,
                arbiterFeeBps,
                milestonesHash_
            )
        );
    }

    function getDeal(uint256 dealId) external view returns (Deal memory) {
        return _requireDeal(dealId);
    }

    function getMilestones(uint256 dealId) external view returns (Milestone[] memory) {
        _requireDeal(dealId);
        return _milestones[dealId];
    }

    function remainingAmount(uint256 dealId) external view returns (uint128) {
        Deal storage deal = _requireDeal(dealId);
        return deal.totalAmount - deal.releasedAmount;
    }

    function dealCount() external view returns (uint256) {
        return nextDealId - 1;
    }

    // -------------------------------------------------------------------------
    // Internal Helpers
    // -------------------------------------------------------------------------

    function _createDeal(address payer, DealParams calldata params, FundingMode mode)
        private
        returns (uint256 dealId, uint128 totalAmount)
    {
        if (payer == address(0) || params.recipient == address(0) || params.arbiter == address(0)) {
            revert ZeroAddress();
        }
        if (
            payer == params.recipient || payer == params.arbiter || params.recipient == params.arbiter
        ) {
            revert InvalidParticipants();
        }
        if (params.deadline <= block.timestamp) {
            revert InvalidDeadline(params.deadline, block.timestamp);
        }
        if (params.arbiterFeeBps > MAX_ARBITER_FEE_BPS) {
            revert ArbiterFeeTooHigh(params.arbiterFeeBps, MAX_ARBITER_FEE_BPS);
        }

        uint256 count = params.milestones.length;
        if (count == 0 || count > MAX_MILESTONES) {
            revert InvalidMilestoneCount(count);
        }

        bytes32 saltKey = keccak256(abi.encode(payer, params.dealSalt));
        if (usedDealSalts[saltKey]) revert DealSaltAlreadyUsed(saltKey);
        usedDealSalts[saltKey] = true;

        uint256 sum = 0;
        for (uint256 i = 0; i < count; ++i) {
            uint128 amt = params.milestones[i].amount;
            if (amt == 0) revert ZeroMilestoneAmount(i);
            sum += amt;
        }
        if (sum > type(uint128).max) revert DealAmountOverflow();
        if (sum > maxDealAmount) revert DealAmountExceedsCeiling(sum, maxDealAmount);

        totalAmount = uint128(sum);
        dealId = nextDealId++;

        _deals[dealId] = Deal({
            payer: payer,
            recipient: params.recipient,
            arbiter: params.arbiter,
            createdAt: uint64(block.timestamp),
            deadline: params.deadline,
            arbiterFeeBps: params.arbiterFeeBps,
            status: DealStatus.Active,
            fundingMode: mode,
            totalAmount: totalAmount,
            releasedAmount: 0,
            dealSalt: params.dealSalt,
            disputeReasonHash: bytes32(0)
        });

        Milestone[] storage stored = _milestones[dealId];
        for (uint256 i = 0; i < count; ++i) {
            stored.push(
                Milestone({
                    descriptionHash: params.milestones[i].descriptionHash,
                    amount: params.milestones[i].amount,
                    released: false
                })
            );
        }

        totalLocked += totalAmount;
        _emitDealCreated(dealId, payer, params, totalAmount, uint8(count), mode);
    }

    function _emitDealCreated(
        uint256 dealId,
        address payer,
        DealParams calldata params,
        uint128 totalAmount,
        uint8 milestoneCount,
        FundingMode mode
    ) private {
        emit DealCreated(
            dealId,
            payer,
            params.recipient,
            params.arbiter,
            totalAmount,
            params.deadline,
            params.arbiterFeeBps,
            milestoneCount,
            mode,
            params.dealSalt
        );
    }

    function _markMilestoneReleased(uint256 dealId, Deal storage deal, uint256 index)
        private
        returns (uint128 amount)
    {
        Milestone[] storage list = _milestones[dealId];
        if (index >= list.length) revert MilestoneOutOfBounds(dealId, index);
        Milestone storage m = list[index];
        if (m.released) revert MilestoneAlreadyReleased(dealId, index);

        m.released = true;
        amount = m.amount;
        deal.releasedAmount += amount;

        emit MilestoneReleased(dealId, index, deal.recipient, amount, deal.totalAmount - deal.releasedAmount);
    }

    function _requireDeal(uint256 dealId) private view returns (Deal storage deal) {
        deal = _deals[dealId];
        if (deal.status == DealStatus.None) revert DealNotFound(dealId);
    }

    function _pullViaTransferFrom(address from, uint256 amount) private {
        uint256 balBefore = token.balanceOf(address(this));
        _safeTransferFrom(address(token), from, address(this), amount);
        uint256 received = token.balanceOf(address(this)) - balBefore;
        if (received != amount) revert UnexpectedBalanceDelta(amount, received);
    }

    function _safeTransfer(address tokenAddr, address to, uint256 value) private {
        (bool ok, bytes memory data) =
            tokenAddr.call(abi.encodeWithSelector(ITUSD8.transfer.selector, to, value));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TokenTransferFailed();
        }
    }

    function _safeTransferFrom(address tokenAddr, address from, address to, uint256 value) private {
        (bool ok, bytes memory data) =
            tokenAddr.call(abi.encodeWithSelector(ITUSD8.transferFrom.selector, from, to, value));
        if (!ok || (data.length != 0 && !abi.decode(data, (bool)))) {
            revert TokenTransferFailed();
        }
    }
}
