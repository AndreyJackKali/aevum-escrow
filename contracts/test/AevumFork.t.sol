// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {AevumEscrow} from "../src/AevumEscrow.sol";
import {ITUSD8} from "../src/interfaces/ITUSD8.sol";

/// @title AevumForkTest
/// @notice End-to-end integration tests running directly against a LIVE fork of QDay Aevum Testnet
///         (Chain 44005, https://rpc-test.qday.info) and the real live tUSD8 contract
///         (0x456569838f1d43009A91ebA4263147Afd7233483).
contract AevumForkTest is Test {
    ITUSD8 internal constant TUSD8 = ITUSD8(0x456569838f1d43009A91ebA4263147Afd7233483);
    bytes32 internal constant PERMIT_TYPEHASH =
        keccak256("Permit(address owner,address spender,uint256 value,uint256 nonce,uint256 deadline)");
    bytes32 internal constant RECEIVE_TYPEHASH = keccak256(
        "ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)"
    );

    AevumEscrow internal escrow;
    address internal owner = makeAddr("aevumOwner");
    uint256 internal payerPk = 0xBEEF1234;
    address internal payer;
    address internal recipient = makeAddr("aevumAgentRecipient");
    address internal arbiter = makeAddr("aevumArbiter");
    address internal relayer = makeAddr("aevumRelayer");

    function setUp() public {
        vm.createSelectFork("https://rpc-test.qday.info");
        payer = vm.addr(payerPk);
        escrow = new AevumEscrow(address(TUSD8), owner, 1_000_000e6);
        deal(address(TUSD8), payer, 1_000e6);
    }

    function _sampleMilestones() internal pure returns (AevumEscrow.MilestoneInput[] memory ms) {
        ms = new AevumEscrow.MilestoneInput[](3);
        ms[0] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("Fork M1: Data Ingest"), amount: 50e6});
        ms[1] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("Fork M2: Model Eval"), amount: 120e6});
        ms[2] = AevumEscrow.MilestoneInput({descriptionHash: keccak256("Fork M3: Report"), amount: 80e6});
    }

    function _forkAuthNonce(AevumEscrow.DealParams memory params) internal view returns (bytes32) {
        bytes32 mHash = escrow.hashMilestones(params.milestones);
        return escrow.authorizationNonce(
            params.dealSalt,
            payer,
            params.recipient,
            params.arbiter,
            params.deadline,
            params.arbiterFeeBps,
            mHash
        );
    }

    function test_fork_realTUSD8_metadataAndDomain() public view {
        assertEq(block.chainid, 44005);
        assertEq(TUSD8.decimals(), 6);
        assertEq(keccak256(bytes(TUSD8.name())), keccak256("tUSD8"));
        assertEq(keccak256(bytes(TUSD8.symbol())), keccak256("tUSD8"));

        bytes32 expectedDomain = keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256("tUSD8"),
                keccak256("2"),
                uint256(44005),
                address(TUSD8)
            )
        );
        assertEq(TUSD8.DOMAIN_SEPARATOR(), expectedDomain);
    }

    function test_fork_gaslessEIP3009_fullMilestoneLifecycle() public {
        AevumEscrow.DealParams memory params = AevumEscrow.DealParams({
            dealSalt: keccak256("aevum-fork-gasless-1"),
            recipient: recipient,
            arbiter: arbiter,
            deadline: uint64(block.timestamp + 3 days),
            arbiterFeeBps: 150,
            milestones: _sampleMilestones()
        });

        uint256 total = 250e6;
        uint256 validBefore = block.timestamp + 1 hours;
        bytes32 nonce = _forkAuthNonce(params);
        bytes32 structHash = keccak256(
            abi.encode(RECEIVE_TYPEHASH, payer, address(escrow), total, uint256(0), validBefore, nonce)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", TUSD8.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payerPk, digest);

        // Relayer executes gasless funding on real live tUSD8
        vm.prank(relayer);
        uint256 dealId = escrow.createAndFundWithAuthorization(
            params,
            AevumEscrow.AuthData({
                payer: payer,
                validAfter: 0,
                validBefore: validBefore,
                v: v,
                r: r,
                s: s
            })
        );

        assertTrue(TUSD8.authorizationState(payer, nonce));
        assertEq(TUSD8.balanceOf(address(escrow)), total);
        assertEq(TUSD8.balanceOf(payer), 750e6);

        // Release milestone 0, then release all remaining
        vm.startPrank(payer);
        escrow.releaseMilestone(dealId, 0);
        assertEq(TUSD8.balanceOf(recipient), 50e6);
        escrow.releaseAllRemaining(dealId);
        vm.stopPrank();

        assertEq(TUSD8.balanceOf(recipient), 250e6);
        assertEq(escrow.totalLocked(), 0);
        assertEq(uint8(escrow.getDeal(dealId).status), uint8(AevumEscrow.DealStatus.Completed));
    }

    function test_fork_singleTxEIP2612PermitAndDisputeSplit() public {
        AevumEscrow.DealParams memory params = AevumEscrow.DealParams({
            dealSalt: keccak256("aevum-fork-permit-1"),
            recipient: recipient,
            arbiter: arbiter,
            deadline: uint64(block.timestamp + 5 days),
            arbiterFeeBps: 200, // 2%
            milestones: _sampleMilestones()
        });

        uint256 total = 250e6;
        uint256 permitDeadline = block.timestamp + 1 hours;
        bytes32 structHash = keccak256(
            abi.encode(PERMIT_TYPEHASH, payer, address(escrow), total, TUSD8.nonces(payer), permitDeadline)
        );
        bytes32 digest = keccak256(abi.encodePacked("\x19\x01", TUSD8.DOMAIN_SEPARATOR(), structHash));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(payerPk, digest);

        vm.prank(payer);
        uint256 dealId = escrow.createAndFundWithPermit(
            params, AevumEscrow.PermitData({deadline: permitDeadline, v: v, r: r, s: s})
        );
        assertEq(TUSD8.balanceOf(address(escrow)), total);

        // Pause new deals -> verify existing deal dispute resolution STILL succeeds on real tUSD8!
        vm.prank(owner);
        escrow.pauseNewDeals(true);

        vm.prank(payer);
        escrow.raiseDispute(dealId, keccak256("Partial delivery dispute on Aevum fork"));

        uint256 payerBefore = TUSD8.balanceOf(payer);
        vm.prank(arbiter);
        escrow.resolveDispute(dealId, 5000); // 50/50 after 2% arbiter fee (5 tUSD8)

        assertEq(TUSD8.balanceOf(arbiter), 5e6);
        assertEq(TUSD8.balanceOf(recipient), 122_500_000);
        assertEq(TUSD8.balanceOf(payer) - payerBefore, 122_500_000);
        assertEq(escrow.totalLocked(), 0);
    }
}
