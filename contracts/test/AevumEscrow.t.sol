// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AevumEscrow} from "../src/AevumEscrow.sol";
import {MockTUSD8} from "../src/mocks/MockTUSD8.sol";

/// @notice Malicious ERC-20 that attempts to re-enter AevumEscrow during transfer().
contract ReentrantMockTUSD8 is MockTUSD8 {
    AevumEscrow public target;
    uint256 public attackDealId;
    bool public attackArmed;

    function armAttack(AevumEscrow target_, uint256 dealId_) external {
        target = target_;
        attackDealId = dealId_;
        attackArmed = true;
    }

    function _transfer(address from, address to, uint256 value) internal override {
        super._transfer(from, to, value);
        if (attackArmed && from == address(target)) {
            attackArmed = false;
            target.releaseMilestone(attackDealId, 1);
        }
    }
}

contract AevumEscrowTest is Test {
    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
    bytes32 internal constant RECEIVE_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    MockTUSD8 internal tusd8;
    AevumEscrow internal escrow;

    address internal owner = makeAddr("owner");
    uint256 internal payerPk = 0xA11CE;
    address internal payer;
    address internal recipient = makeAddr("recipient");
    address internal arbiter = makeAddr("arbiter");
    address internal relayer = makeAddr("relayer");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant INITIAL_MAX_DEAL = 100_000e6;

    function setUp() public {
        payer = vm.addr(payerPk);
        tusd8 = new MockTUSD8();
        escrow = new AevumEscrow(address(tusd8), owner, INITIAL_MAX_DEAL);
        tusd8.mint(payer, 50_000e6);
    }

    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    function _threeMilestones() internal pure returns (AevumEscrow.MilestoneInput[] memory ms) {
        ms = new AevumEscrow.MilestoneInput[](3);
        ms[0] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("M1: Spec"), amount: 100e6});
        ms[1] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("M2: Build"), amount: 250e6});
        ms[2] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("M3: Audit"), amount: 150e6});
    }

    function _defaultParams(bytes32 salt) internal view returns (AevumEscrow.DealParams memory) {
        return AevumEscrow.DealParams({
            dealSalt: salt,
            recipient: recipient,
            arbiter: arbiter,
            deadline: uint64(block.timestamp + 7 days),
            arbiterFeeBps: 200, // 2.00%
            milestones: _threeMilestones()
        });
    }

    function _signPermit(uint256 pk, address spender, uint256 value, uint256 deadline)
        internal
        view
        returns (AevumEscrow.PermitData memory pd)
    {
        address signer = vm.addr(pk);
        bytes32 structHash =
            keccak256(abi.encode(PERMIT_TYPEHASH, signer, spender, value, tusd8.nonces(signer), deadline));
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", tusd8.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return AevumEscrow.PermitData({deadline: deadline, v: v, r: r, s: s});
    }

    function _signAuth(
        uint256 pk,
        AevumEscrow.DealParams memory params,
        uint256 totalAmount,
        uint256 validAfter,
        uint256 validBefore
    ) internal view returns (AevumEscrow.AuthData memory auth) {
        address signer = vm.addr(pk);
        bytes32 nonce = _computeAuthNonce(signer, params);
        bytes32 structHash = keccak256(
            abi.encode(RECEIVE_TYPEHASH, signer, address(escrow), totalAmount, validAfter, validBefore, nonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", tusd8.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(pk, digest);
        return AevumEscrow.AuthData({
            payer: signer,
            validAfter: validAfter,
            validBefore: validBefore,
            v: v,
            r: r,
            s: s
        });
    }

    function _computeAuthNonce(address signer, AevumEscrow.DealParams memory params)
        internal
        view
        returns (bytes32)
    {
        bytes32 mHash = escrow.hashMilestones(params.milestones);
        return escrow.authorizationNonce(
            params.dealSalt,
            signer,
            params.recipient,
            params.arbiter,
            params.deadline,
            params.arbiterFeeBps,
            mHash
        );
    }

    // -------------------------------------------------------------------------
    // 1. Standard Multi-Milestone Flow
    // -------------------------------------------------------------------------

    function test_standardCreateAndMilestoneReleases() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-1"));

        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        uint256 dealId = escrow.createAndFund(params);
        vm.stopPrank();

        assertEq(dealId, 1);
        assertEq(escrow.dealCount(), 1);
        assertEq(escrow.totalLocked(), 500e6);
        assertEq(escrow.remainingAmount(dealId), 500e6);
        assertEq(tusd8.balanceOf(address(escrow)), 500e6);

        AevumEscrow.Deal memory d = escrow.getDeal(dealId);
        assertEq(d.payer, payer);
        assertEq(d.recipient, recipient);
        assertEq(d.arbiter, arbiter);
        assertEq(uint8(d.status), uint8(AevumEscrow.DealStatus.Active));
        assertEq(uint8(d.fundingMode), uint8(AevumEscrow.FundingMode.Standard));

        // Release milestone 0 (100 tUSD8)
        vm.prank(payer);
        escrow.releaseMilestone(dealId, 0);
        assertEq(tusd8.balanceOf(recipient), 100e6);
        assertEq(escrow.remainingAmount(dealId), 400e6);
        assertEq(escrow.totalLocked(), 400e6);

        // Batch release milestones 1 & 2 (400 tUSD8) -> auto completes deal
        uint256[] memory indices = new uint256[](2);
        indices[0] = 1;
        indices[1] = 2;
        vm.prank(payer);
        escrow.releaseMilestones(dealId, indices);

        assertEq(tusd8.balanceOf(recipient), 500e6);
        assertEq(escrow.totalLocked(), 0);
        assertEq(uint8(escrow.getDeal(dealId).status), uint8(AevumEscrow.DealStatus.Completed));
    }

    function test_releaseAllRemaining() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-release-all"));
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        uint256 dealId = escrow.createAndFund(params);
        escrow.releaseMilestone(dealId, 1);
        escrow.releaseAllRemaining(dealId);
        vm.stopPrank();

        assertEq(tusd8.balanceOf(recipient), 500e6);
        assertEq(escrow.totalLocked(), 0);
        assertEq(uint8(escrow.getDeal(dealId).status), uint8(AevumEscrow.DealStatus.Completed));
    }

    // -------------------------------------------------------------------------
    // 2. EIP-2612 Permit Funding (1-tx + Front-Run Safe)
    // -------------------------------------------------------------------------

    function test_createAndFundWithPermit() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-permit"));
        AevumEscrow.PermitData memory pd = _signPermit(payerPk, address(escrow), 500e6, block.timestamp + 1 hours);

        vm.prank(payer);
        uint256 dealId = escrow.createAndFundWithPermit(params, pd);

        assertEq(dealId, 1);
        assertEq(uint8(escrow.getDeal(dealId).fundingMode), uint8(AevumEscrow.FundingMode.Permit2612));
        assertEq(tusd8.balanceOf(address(escrow)), 500e6);
    }

    function test_createAndFundWithPermit_frontRunResilient() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-permit-frontrun"));
        AevumEscrow.PermitData memory pd = _signPermit(payerPk, address(escrow), 500e6, block.timestamp + 1 hours);

        // Attacker front-runs the permit call directly on tUSD8
        vm.prank(stranger);
        tusd8.permit(payer, address(escrow), 500e6, pd.deadline, pd.v, pd.r, pd.s);

        // Payer's tx STILL succeeds because try/catch neutralizes permit front-running griefing!
        vm.prank(payer);
        uint256 dealId = escrow.createAndFundWithPermit(params, pd);
        assertEq(dealId, 1);
        assertEq(tusd8.balanceOf(address(escrow)), 500e6);
    }

    // -------------------------------------------------------------------------
    // 3. Gasless EIP-3009 Authorization Funding + Parameter Binding
    // -------------------------------------------------------------------------

    function test_createAndFundWithAuthorization_gaslessRelayer() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-gasless-3009"));
        AevumEscrow.AuthData memory auth = _signAuth(payerPk, params, 500e6, 0, block.timestamp + 1 hours);

        // Relayer submits on behalf of payer (payer pays 0 native gas!)
        vm.prank(relayer);
        uint256 dealId = escrow.createAndFundWithAuthorization(params, auth);

        AevumEscrow.Deal memory d = escrow.getDeal(dealId);
        assertEq(d.payer, payer);
        assertEq(uint8(d.fundingMode), uint8(AevumEscrow.FundingMode.Auth3009));
        assertEq(tusd8.balanceOf(address(escrow)), 500e6);

        // Replaying the same salt reverts
        vm.prank(relayer);
        vm.expectRevert();
        escrow.createAndFundWithAuthorization(params, auth);
    }

    function test_createAndFundWithAuthorization_relayerCannotTamperRecipient() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-tamper"));
        AevumEscrow.AuthData memory auth = _signAuth(payerPk, params, 500e6, 0, block.timestamp + 1 hours);

        // Malicious relayer tries to swap recipient to themselves
        params.recipient = relayer;
        vm.prank(relayer);
        vm.expectRevert(MockTUSD8.InvalidSignature.selector);
        escrow.createAndFundWithAuthorization(params, auth);
    }

    // -------------------------------------------------------------------------
    // 4. Dispute & Arbiter Resolution
    // -------------------------------------------------------------------------

    function test_disputeAndArbiterSplitResolution() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-dispute"));
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        uint256 dealId = escrow.createAndFund(params);
        escrow.releaseMilestone(dealId, 0); // 100e6 already released; 400e6 remaining
        vm.stopPrank();

        // Recipient raises dispute
        vm.prank(recipient);
        escrow.raiseDispute(dealId, keccak256("Scope delivered, payer unresponsive"));
        assertEq(uint8(escrow.getDeal(dealId).status), uint8(AevumEscrow.DealStatus.Disputed));

        // Arbiter resolves 60% to recipient, 40% to payer after 2.00% arbiter fee
        // remaining = 400e6 -> arbiterFee = 8e6, distributable = 392e6
        // recipientPayout = 235.2e6 (235_200_000), payerRefund = 156.8e6 (156_800_000)
        uint256 payerBefore = tusd8.balanceOf(payer);
        vm.prank(arbiter);
        escrow.resolveDispute(dealId, 6000);

        assertEq(tusd8.balanceOf(arbiter), 8e6);
        assertEq(tusd8.balanceOf(recipient), 100e6 + 235_200_000);
        assertEq(tusd8.balanceOf(payer) - payerBefore, 156_800_000);
        assertEq(escrow.totalLocked(), 0);
        assertEq(uint8(escrow.getDeal(dealId).status), uint8(AevumEscrow.DealStatus.Resolved));
    }

    function test_arbiterFeeCapEnforced() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-high-fee"));
        params.arbiterFeeBps = 251; // > 250 bps cap

        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        vm.expectRevert(abi.encodeWithSelector(AevumEscrow.ArbiterFeeTooHigh.selector, 251, 250));
        escrow.createAndFund(params);
        vm.stopPrank();
    }

    // -------------------------------------------------------------------------
    // 5. Deadline Refund & Arbiter Inactivity Failsafe
    // -------------------------------------------------------------------------

    function test_claimExpiredRefund_activeDeal() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-expire"));
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        uint256 dealId = escrow.createAndFund(params);
        escrow.releaseMilestone(dealId, 0); // 400e6 remaining
        vm.stopPrank();

        // Cannot refund before deadline
        vm.expectRevert();
        escrow.claimExpiredRefund(dealId);

        // Warp past deadline -> anyone can trigger refund strictly to payer
        vm.warp(params.deadline + 1);
        uint256 payerBefore = tusd8.balanceOf(payer);
        vm.prank(stranger);
        escrow.claimExpiredRefund(dealId);

        assertEq(tusd8.balanceOf(payer) - payerBefore, 400e6);
        assertEq(escrow.totalLocked(), 0);
        assertEq(uint8(escrow.getDeal(dealId).status), uint8(AevumEscrow.DealStatus.Refunded));
    }

    function test_claimExpiredRefund_disputedArbiterInactivityFailsafe() public {
        AevumEscrow.DealParams memory params = _defaultParams(keccak256("deal-arbiter-vanished"));
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        uint256 dealId = escrow.createAndFund(params);
        escrow.raiseDispute(dealId, keccak256("Dispute"));
        vm.stopPrank();

        // At deadline + 1 day, still within 7-day arbiter grace period -> reverts
        vm.warp(params.deadline + 1 days);
        vm.expectRevert();
        escrow.claimExpiredRefund(dealId);

        // Past deadline + 7 days grace period -> payer recovers funds automatically
        vm.warp(params.deadline + escrow.ARBITER_GRACE_PERIOD() + 1);
        uint256 payerBefore = tusd8.balanceOf(payer);
        vm.prank(payer);
        escrow.claimExpiredRefund(dealId);
        assertEq(tusd8.balanceOf(payer) - payerBefore, 500e6);
        assertEq(escrow.totalLocked(), 0);
    }

    // -------------------------------------------------------------------------
    // 6. Safety Circuit Breaker Invariant (Pause NEVER Traps Existing Funds)
    // -------------------------------------------------------------------------

    function test_pauseBlocksNewDealsButNeverTrapsExistingFunds() public {
        // Create 3 deals before pause
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 1_500e6);
        uint256 dRelease = escrow.createAndFund(_defaultParams(keccak256("d-release")));
        uint256 dDispute = escrow.createAndFund(_defaultParams(keccak256("d-dispute")));
        uint256 dRefund = escrow.createAndFund(_defaultParams(keccak256("d-refund")));
        vm.stopPrank();

        // Owner activates emergency circuit breaker
        vm.prank(owner);
        escrow.pauseNewDeals(true);
        assertTrue(escrow.newDealsPaused());

        // New deals MUST revert under all 3 funding rails
        AevumEscrow.DealParams memory blocked = _defaultParams(keccak256("d-blocked"));
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        vm.expectRevert(AevumEscrow.NewDealsArePaused.selector);
        escrow.createAndFund(blocked);
        vm.stopPrank();

        AevumEscrow.PermitData memory pd = _signPermit(payerPk, address(escrow), 500e6, block.timestamp + 1 hours);
        vm.prank(payer);
        vm.expectRevert(AevumEscrow.NewDealsArePaused.selector);
        escrow.createAndFundWithPermit(blocked, pd);

        AevumEscrow.AuthData memory auth = _signAuth(payerPk, blocked, 500e6, 0, block.timestamp + 1 hours);
        vm.prank(relayer);
        vm.expectRevert(AevumEscrow.NewDealsArePaused.selector);
        escrow.createAndFundWithAuthorization(blocked, auth);

        // Existing deal 1: release STILL WORKS while paused!
        vm.prank(payer);
        escrow.releaseAllRemaining(dRelease);
        assertEq(uint8(escrow.getDeal(dRelease).status), uint8(AevumEscrow.DealStatus.Completed));

        // Existing deal 2: dispute & arbiter resolution STILL WORK while paused!
        vm.prank(payer);
        escrow.raiseDispute(dDispute, keccak256("Paused dispute"));
        vm.prank(arbiter);
        escrow.resolveDispute(dDispute, 5000);
        assertEq(uint8(escrow.getDeal(dDispute).status), uint8(AevumEscrow.DealStatus.Resolved));

        // Existing deal 3: expired refund STILL WORKS while paused!
        vm.warp(block.timestamp + 8 days);
        vm.prank(payer);
        escrow.claimExpiredRefund(dRefund);
        assertEq(uint8(escrow.getDeal(dRefund).status), uint8(AevumEscrow.DealStatus.Refunded));

        assertEq(escrow.totalLocked(), 0);
    }

    // -------------------------------------------------------------------------
    // 7. Spending Ceiling, Stray Recovery, Access Control & Reentrancy
    // -------------------------------------------------------------------------

    function test_spendingCeilingEnforced() public {
        vm.prank(owner);
        escrow.setMaxDealAmount(400e6);

        AevumEscrow.DealParams memory params = _defaultParams(keccak256("over-ceiling"));
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        vm.expectRevert(abi.encodeWithSelector(AevumEscrow.DealAmountExceedsCeiling.selector, 500e6, 400e6));
        escrow.createAndFund(params);
        vm.stopPrank();
    }

    function test_strayTokenRecoveryCannotTouchLockedFunds() public {
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        escrow.createAndFund(_defaultParams(keccak256("locked-check")));
        // Accidentally transfer 25 extra tUSD8 straight to contract
        tusd8.transfer(address(escrow), 25e6);
        vm.stopPrank();

        // Owner cannot sweep 26 tUSD8 (would touch locked escrow funds)
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(AevumEscrow.InsufficientStrayBalance.selector, 26e6, 25e6));
        escrow.recoverStrayTokens(address(tusd8), owner, 26e6);

        // Owner CAN sweep exact 25 stray tUSD8
        vm.prank(owner);
        escrow.recoverStrayTokens(address(tusd8), owner, 25e6);
        assertEq(tusd8.balanceOf(owner), 25e6);
        assertEq(tusd8.balanceOf(address(escrow)), 500e6);
    }

    function test_unauthorizedAccessReverts() public {
        vm.startPrank(payer);
        tusd8.approve(address(escrow), 500e6);
        uint256 dealId = escrow.createAndFund(_defaultParams(keccak256("auth-check")));
        vm.stopPrank();

        vm.prank(recipient);
        vm.expectRevert(AevumEscrow.Unauthorized.selector);
        escrow.releaseMilestone(dealId, 0);

        vm.prank(stranger);
        vm.expectRevert(AevumEscrow.Unauthorized.selector);
        escrow.raiseDispute(dealId, keccak256("nope"));

        vm.prank(payer);
        escrow.raiseDispute(dealId, keccak256("legit"));

        vm.prank(payer);
        vm.expectRevert(AevumEscrow.Unauthorized.selector);
        escrow.resolveDispute(dealId, 5000);

        vm.prank(stranger);
        vm.expectRevert(AevumEscrow.Unauthorized.selector);
        escrow.pauseNewDeals(true);
    }

    function test_twoStepOwnershipTransfer() public {
        address newOwner = makeAddr("newOwner");
        vm.prank(owner);
        escrow.transferOwnership(newOwner);
        assertEq(escrow.owner(), owner);

        vm.prank(stranger);
        vm.expectRevert(AevumEscrow.Unauthorized.selector);
        escrow.acceptOwnership();

        vm.prank(newOwner);
        escrow.acceptOwnership();
        assertEq(escrow.owner(), newOwner);
    }

    function test_reentrancyBlocked() public {
        ReentrantMockTUSD8 evilToken = new ReentrantMockTUSD8();
        AevumEscrow evilEscrow = new AevumEscrow(address(evilToken), owner, INITIAL_MAX_DEAL);
        evilToken.mint(payer, 1_000e6);

        AevumEscrow.DealParams memory params = _defaultParams(keccak256("reenter"));
        vm.startPrank(payer);
        evilToken.approve(address(evilEscrow), 500e6);
        uint256 dealId = evilEscrow.createAndFund(params);
        vm.stopPrank();

        evilToken.armAttack(evilEscrow, dealId);

        vm.prank(payer);
        vm.expectRevert(AevumEscrow.TokenTransferFailed.selector);
        evilEscrow.releaseMilestone(dealId, 0);
    }

    // -------------------------------------------------------------------------
    // 8. Fuzz Tests (Accounting Conservation Invariants)
    // -------------------------------------------------------------------------

    function testFuzz_disputeSplitConservesAllPrincipal(
        uint128 m1,
        uint128 m2,
        uint16 feeBps,
        uint16 recipientBps
    ) public {
        m1 = uint128(bound(m1, 1, 20_000e6));
        m2 = uint128(bound(m2, 1, 20_000e6));
        feeBps = uint16(bound(feeBps, 0, 250));
        recipientBps = uint16(bound(recipientBps, 0, 10_000));

        uint256 total = uint256(m1) + uint256(m2);
        AevumEscrow.MilestoneInput[] memory ms = new AevumEscrow.MilestoneInput[](2);
        ms[0] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("F1"), amount: m1});
        ms[1] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("F2"), amount: m2});

        AevumEscrow.DealParams memory params = AevumEscrow.DealParams({
            dealSalt: keccak256(abi.encode(m1, m2, feeBps, recipientBps)),
            recipient: recipient,
            arbiter: arbiter,
            deadline: uint64(block.timestamp + 3 days),
            arbiterFeeBps: feeBps,
            milestones: ms
        });

        vm.startPrank(payer);
        tusd8.approve(address(escrow), total);
        uint256 dealId = escrow.createAndFund(params);
        escrow.releaseMilestone(dealId, 0);
        escrow.raiseDispute(dealId, keccak256("fuzz-dispute"));
        vm.stopPrank();

        uint256 payerBefore = tusd8.balanceOf(payer);
        uint256 recipBefore = tusd8.balanceOf(recipient);
        uint256 arbBefore = tusd8.balanceOf(arbiter);

        vm.prank(arbiter);
        escrow.resolveDispute(dealId, recipientBps);

        uint256 payerGain = tusd8.balanceOf(payer) - payerBefore;
        uint256 recipGain = tusd8.balanceOf(recipient) - recipBefore;
        uint256 arbGain = tusd8.balanceOf(arbiter) - arbBefore;

        // Conservation of value: 100% of remaining milestone m2 accounted for, 0 dust lost
        assertEq(payerGain + recipGain + arbGain, m2);
        assertEq(escrow.totalLocked(), 0);
        assertEq(tusd8.balanceOf(address(escrow)), 0);
    }
}
