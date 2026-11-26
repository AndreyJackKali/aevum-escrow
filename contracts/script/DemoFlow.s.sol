// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AevumEscrow} from "../src/AevumEscrow.sol";
import {ITUSD8} from "../src/interfaces/ITUSD8.sol";

/// @title DemoFlow
/// @notice Executes an end-to-end 3-milestone tUSD8 escrow lifecycle against a deployed AevumEscrow.
/// @dev Usage:
///      ESCROW_ADDRESS=0x... RECIPIENT=0x... ARBITER=0x... \
///      forge script script/DemoFlow.s.sol:DemoFlow \
///        --rpc-url https://rpc-test.qday.info \
///        --account aevum-deployer \
///        --evm-version shanghai --legacy --broadcast
contract DemoFlow is Script {
    address public constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;

    function run() external {
        address escrowAddr = vm.envAddress("ESCROW_ADDRESS");
        address recipient = vm.envOr("RECIPIENT", address(0x000000000000000000000000000000000000dEaD));
        address arbiter = vm.envOr("ARBITER", address(0x000000000000000000000000000000000000bEEF));

        AevumEscrow escrow = AevumEscrow(escrowAddr);
        ITUSD8 tusd8 = ITUSD8(address(escrow.token()));

        AevumEscrow.MilestoneInput[] memory milestones = new AevumEscrow.MilestoneInput[](3);
        milestones[0] = AevumEscrow.MilestoneInput({
            descriptionHash: keccak256("Milestone 1: Agent API Architecture & Spec"),
            amount: 1_000_000 // 1.00 tUSD8
        });
        milestones[1] = AevumEscrow.MilestoneInput({
            descriptionHash: keccak256("Milestone 2: Shanghai-Safe Smart Contract Delivery"),
            amount: 1_500_000 // 1.50 tUSD8
        });
        milestones[2] = AevumEscrow.MilestoneInput({
            descriptionHash: keccak256("Milestone 3: Production Verification & Handover"),
            amount: 500_000 // 0.50 tUSD8
        });

        uint256 total = 3_000_000; // 3.00 tUSD8
        AevumEscrow.DealParams memory params = AevumEscrow.DealParams({
            dealSalt: keccak256(abi.encodePacked("aevum-demo-", block.timestamp)),
            recipient: recipient,
            arbiter: arbiter,
            deadline: uint64(block.timestamp + 3 days),
            arbiterFeeBps: 150, // 1.50%
            milestones: milestones
        });

        vm.startBroadcast();
        tusd8.approve(escrowAddr, total);
        uint256 dealId = escrow.createAndFund(params);
        escrow.releaseMilestone(dealId, 0);
        escrow.releaseAllRemaining(dealId);
        vm.stopBroadcast();

        console2.log("=== Demo Lifecycle Completed ===");
        console2.log("Deal ID:         ", dealId);
        console2.log("Total Settled:   ", total);
        console2.log("Recipient:       ", recipient);
    }
}
