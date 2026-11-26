// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {AevumEscrow} from "../src/AevumEscrow.sol";

/// @title DeployAevum
/// @notice Deploys AevumEscrow to QDay Aevum Testnet (Chain 44005) using real tUSD8.
/// @dev Usage (never store private keys in files; use Foundry encrypted keystore):
///      cast wallet import aevum-deployer --interactive
///      forge script script/DeployAevum.s.sol:DeployAevum \
///        --rpc-url https://rpc-test.qday.info \
///        --account aevum-deployer \
///        --evm-version shanghai --legacy --broadcast
contract DeployAevum is Script {
    address public constant AEVUM_TUSD8 = 0x456569838f1d43009A91ebA4263147Afd7233483;
    uint256 public constant DEFAULT_MAX_DEAL_AMOUNT = 1_000_000e6; // 1,000,000 tUSD8

    function run() external returns (AevumEscrow escrow) {
        address tokenAddr = vm.envOr("TOKEN_ADDRESS", AEVUM_TUSD8);
        uint256 maxDealAmount = vm.envOr("MAX_DEAL_AMOUNT", DEFAULT_MAX_DEAL_AMOUNT);
        address ownerAddr = vm.envOr("OWNER_ADDRESS", msg.sender);

        vm.startBroadcast();
        escrow = new AevumEscrow(tokenAddr, ownerAddr, maxDealAmount);
        vm.stopBroadcast();

        console2.log("=== AevumEscrow Deployed ===");
        console2.log("Chain ID:        ", block.chainid);
        console2.log("Deploy Block:    ", block.number);
        console2.log("AevumEscrow:     ", address(escrow));
        console2.log("tUSD8 Token:     ", tokenAddr);
        console2.log("Owner:           ", ownerAddr);
        console2.log("Max Deal Amount: ", maxDealAmount);

        if (vm.envOr("WRITE_DEPLOYMENTS", false)) {
            string memory json = string.concat(
                "{\n",
                '  "network": "QDay Aevum Testnet",\n',
                '  "chainId": ',
                vm.toString(block.chainid),
                ",\n",
                '  "rpcUrl": "https://rpc-test.qday.info",\n',
                '  "explorerUrl": "https://explorer-test.qday.info",\n',
                '  "evmVersion": "shanghai",\n',
                '  "tusd8": "',
                vm.toString(tokenAddr),
                '",\n',
                '  "multicall3": "0xcA11bde05977b3631167028862bE2a173976CA11",\n',
                '  "escrow": "',
                vm.toString(address(escrow)),
                '",\n',
                '  "owner": "',
                vm.toString(ownerAddr),
                '",\n',
                '  "deployBlock": ',
                vm.toString(block.number),
                ",\n",
                '  "maxDealAmount": "',
                vm.toString(maxDealAmount),
                '",\n',
                '  "status": "deployed"\n',
                "}\n"
            );
            vm.writeFile("../frontend/public/deployments.json", json);
            console2.log("Updated ../frontend/public/deployments.json");
        }
    }
}
