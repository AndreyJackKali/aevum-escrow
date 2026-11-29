# AevumEscrow — Gasless Programmable `tUSD8` Milestone Escrow & Agent Settlement Hub

[![CI](https://github.com/AndreyJackKali/aevum-escrow/actions/workflows/ci.yml/badge.svg)](https://github.com/AndreyJackKali/aevum-escrow/actions/workflows/ci.yml)
[![Deploy Pages](https://github.com/AndreyJackKali/aevum-escrow/actions/workflows/pages.yml/badge.svg)](https://github.com/AndreyJackKali/aevum-escrow/actions/workflows/pages.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981.svg)](LICENSE)

> **Live Interactive Demo:** https://andreyjackkali.github.io/aevum-escrow/  
> **Live `AevumEscrow` (Chain `44005`):** [`0xb32e113F70247d44b5e986dD56A1008Cc175f406`](https://explorer-test.qday.info/address/0xb32e113F70247d44b5e986dD56A1008Cc175f406) (Block `#4,415,259`)  
> **60s HD Video Demo:** https://andreyjackkali.github.io/aevum-escrow/demo.mp4  
> **1-Page Judge Brief:** https://andreyjackkali.github.io/aevum-escrow/judge-brief.html

**AevumEscrow** is a production-grade, non-custodial programmable **`tUSD8`** milestone escrow and settlement hub **deployed live and verified end-to-end on QDay Aevum Testnet (Chain ID `44005`, Shanghai EVM)** for **Aevum Builder Challenge #1**.

It enables **AI agents, freelancers, and B2B counterparties** to lock and progressively release `tUSD8` across multi-milestone schedules with **zero native `tQDAY` gas required from the payer** via `tUSD8`'s native **EIP-3009 `receiveWithAuthorization`**, **single-transaction EIP-2612 `permit`**, capped neutral arbitration (`<= 2.50%`), automatic deadline refunds, and an emergency circuit breaker that **never traps existing funds**.

---

## Live QDay Aevum Testnet Deployment & On-Chain E2E Proof (Chain `44005`)

All three funding rails (`Standard ERC-20`, `Gasless EIP-3009 receiveWithAuthorization`, and `1-Tx EIP-2612 permit`) were executed and settled end-to-end on **live QDay Aevum Testnet (`44005`)** with real `tUSD8` (`2.50 tUSD8` settled across 3 completed multi-milestone deals; full manifest in [`deployments/qday-testnet.json`](deployments/qday-testnet.json)):

| Step | Rail | Action | Block | Status | Explorer Proof |
|---|---|---|---:|:---:|---|
| 0 | **Deploy** | Deploy `AevumEscrow` (`0xb32e113F70247d44b5e986dD56A1008Cc175f406`, Shanghai EVM) | `4415259` | `1` | [`0x2d91b4...62a6ea`](https://explorer-test.qday.info/tx/0x2d91b4ffeb049a6b3def208848e6363b52241e04f3aeeb2993e209139562a6ea) |
| 1 | **Standard ERC-20** | Deal #1: `tUSD8.approve(escrow, 1.00 tUSD8)` | `4415342` | `1` | [`0xe96ea7...a18ecf`](https://explorer-test.qday.info/tx/0xe96ea703f5a8e63e441826a69c72ea5409d32970b4224cfd19141a475fa18ecf) |
| 2 | **Standard ERC-20** | Deal #1: `createAndFund` (`1.00 tUSD8`: `0.40` + `0.60`) | `4415346` | `1` | [`0xaafe21...fe8b62`](https://explorer-test.qday.info/tx/0xaafe2118815a032176cd2e5e2bb5369f89c164bde79619b09675ef3890fe8b62) |
| 3 | **Standard ERC-20** | Deal #1: `releaseMilestone(1, 0)` (`0.40 tUSD8`) | `4415351` | `1` | [`0xd772b6...5e0d04`](https://explorer-test.qday.info/tx/0xd772b61924d8d87d9072d4257563660c084b74829c8721d56c3d991ad35e0d04) |
| 4 | **Standard ERC-20** | Deal #1: `releaseAllRemaining(1)` (`0.60 tUSD8` -> `Completed`) | `4415355` | `1` | [`0x4ed952...90d5a8`](https://explorer-test.qday.info/tx/0x4ed952dc33e6d0cf7529a89acc0d9b7df31da7774e19f2a44cc531a15b90d5a8) |
| 5 | **Gasless EIP-3009** | Deal #2: `createAndFundWithAuthorization` (`1.00 tUSD8`, **0 approve tx!**) | `4415401` | `1` | [`0x39541e...33258b`](https://explorer-test.qday.info/tx/0x39541eb1f1d27d33d036eaaeb5872ed955a9532cd87afc07751db9ff7f33258b) |
| 6 | **Gasless EIP-3009** | Deal #2: `releaseMilestone(2, 0)` (`0.50 tUSD8`) | `4415406` | `1` | [`0x1edbd2...07fd49`](https://explorer-test.qday.info/tx/0x1edbd2484bf583cbe3fe3571726cac905b1d157eea01d10d69f293a0bb07fd49) |
| 7 | **Gasless EIP-3009** | Deal #2: `releaseAllRemaining(2)` (`0.50 tUSD8` -> `Completed`) | `4415409` | `1` | [`0xb48c99...91227b`](https://explorer-test.qday.info/tx/0xb48c99102ffea219d324af8d542dff92736466eb46c5002a03982216c191227b) |
| 8 | **1-Tx EIP-2612** | Deal #3: `createAndFundWithPermit` (`0.50 tUSD8`, 1-tx permit+fund) | `4415413` | `1` | [`0xe42bf2...118dc3`](https://explorer-test.qday.info/tx/0xe42bf2aa3ed7dbeb39b1512e5303726f06228f95a20c2afbdbd4378bcc118dc3) |
| 9 | **1-Tx EIP-2612** | Deal #3: `releaseAllRemaining(3)` (`0.50 tUSD8` -> `Completed`) | `4415416` | `1` | [`0x957902...2de31a`](https://explorer-test.qday.info/tx/0x9579023e35c390b444a7a3aa9f95d947f6f718d8fdb16ac6efdff360a42de31a) |

Verified final on-chain state (`https://rpc-test.qday.info`): `dealCount() == 3`, `totalLocked() == 0`, `newDealsPaused() == false`, recipient `0x00000000000000000000000000000000000Ae701` received `2.500000 tUSD8`.

---

## Architecture

```
                         ┌──────────────────────────────────────────────────────────┐
                         │                AevumEscrow (Shanghai EVM)                │
                         │            solc 0.8.24 · 0 Cancun Opcodes                │
                         ├──────────────────────────────────────────────────────────┤
  Rail 1: Standard  ───▶ │ createAndFund(params)          ──▶ tUSD8.transferFrom    │
  Rail 2: 1-Tx      ───▶ │ createAndFundWithPermit(...)   ──▶ try permit + pull     │
  Rail 3: Gasless   ───▶ │ createAndFundWithAuthorization ──▶ receiveWithAuth       │
   (0 tQDAY payer)       │   ↳ nonce = keccak256(this, chainId, salt, payer,        │
                         │     recipient, arbiter, deadline, feeBps, milestonesHash)│
                         ├──────────────────────────────────────────────────────────┤
  Progressive Pay   ───▶ │ releaseMilestone / releaseMilestones / releaseAll        │
  Dispute & Split   ───▶ │ raiseDispute ──▶ resolveDispute (bps split, fee <=250bps)│
  Refund & Failsafe ───▶ │ claimExpiredRefund (deadline | disputed + 7d grace)      │
  Safety Controls   ───▶ │ pauseNewDeals (NEVER blocks settlement/dispute/refund!)  │
                         │ maxDealAmount ceiling · totalLocked stray protection     │
                         └────────────────────────────┬─────────────────────────────┘
                                                      │ Live tUSD8 (6 decimals, EIP-712 v2)
                                                      ▼
                            0x456569838f1d43009A91ebA4263147Afd7233483 (Chain 44005)
```

---

## Verified Aevum Testnet Parameters (Chain `44005`)

| Parameter | Value |
|---|---|
| Network | **QDay Aevum Testnet** |
| Chain ID | `44005` (`0xabe5`) |
| RPC URL | `https://rpc-test.qday.info` (HTTPS only, `eth_getLogs` max 1,000 blocks) |
| Explorer | https://explorer-test.qday.info |
| EVM Version | **Shanghai** (`evm_version = "shanghai"` — verified 0 Cancun opcodes via `scripts/check-shanghai.mjs`) |
| Live `AevumEscrow` | [`0xb32e113F70247d44b5e986dD56A1008Cc175f406`](https://explorer-test.qday.info/address/0xb32e113F70247d44b5e986dD56A1008Cc175f406) (Deploy Block `4415259`, Tx [`0x2d91b4...62a6ea`](https://explorer-test.qday.info/tx/0x2d91b4ffeb049a6b3def208848e6363b52241e04f3aeeb2993e209139562a6ea)) |
| Live `tUSD8` | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) (6 decimals, EIP-2612 + EIP-3009, EIP-712 `name: "tUSD8"`, `version: "2"`) |
| `DOMAIN_SEPARATOR` | `0x7838e6c46f8f9874236c9747d9896552a03d22c7c3e701b198879de2cb658022` |
| `Multicall3` | `0xcA11bde05977b3631167028862bE2a173976CA11` |
| Deployer / Owner | [`0x5C7852265dAC8d322d761ca5308D18986CCAb32C`](https://explorer-test.qday.info/address/0x5C7852265dAC8d322d761ca5308D18986CCAb32C) (no keys stored in repo) |

---

## Safety, Trust & Protocol Invariants

1. **Non-Custodial Circuit Breaker (`pauseNewDeals`)**: Pausing ONLY blocks creating new deals. Existing escrows can **always** be released, disputed, resolved, or refunded past deadline—admin can never freeze or trap user funds.
2. **Parameter-Bound EIP-3009 Nonces**: `authorizationNonce(...)` hashes the escrow address, `chainId`, `dealSalt`, `payer`, `recipient`, `arbiter`, `deadline`, `arbiterFeeBps`, and `hashMilestones(milestones)`. Relayers cannot tamper with any deal parameter without invalidating the payer's EIP-712 signature.
3. **Front-Run Safe EIP-2612 Permit**: `permit()` is wrapped in `try/catch` before strict balance-delta `transferFrom`, neutralizing permit front-running griefing attacks.
4. **Hard-Capped Arbiter Fee (`<= 250 bps`)**: Validated at deal creation (`MAX_ARBITER_FEE_BPS = 250`, i.e., `<= 2.50%`), preventing retroactive fee hikes.
5. **Arbiter Inactivity Failsafe (`deadline + 7 days`)**: If an arbiter vanishes after a dispute is raised, `claimExpiredRefund` unlocks after `deadline + ARBITER_GRACE_PERIOD` so funds can never be locked indefinitely.
6. **Spending Ceiling & Stray Token Protection**: `maxDealAmount` bounds single-deal exposure, `totalLocked` strictly protects escrow liabilities during `recoverStrayTokens`, classic storage `ReentrancyGuard` blocks reentrancy without Cancun transient opcodes, and two-step ownership prevents accidental handover.

---

## Quickstart & Local Verification

### 1. Smart Contracts (Foundry + Shanghai Check + Live Aevum Fork Tests)

```bash
git clone https://github.com/AndreyJackKali/aevum-escrow.git
cd aevum-escrow/contracts
forge install foundry-rs/forge-std --no-git
forge build
node ../scripts/check-shanghai.mjs out
forge test -vv
```

Verified test coverage (**20/20 passing**):
- **17 unit + 256-run fuzz tests** (`contracts/test/AevumEscrow.t.sol`): standard multi-milestone flow, batch/all release, EIP-2612 permit + front-run resilience, gasless EIP-3009 relayer + anti-tampering + replay rejection, dispute split math, arbiter fee cap, expired refund + 7-day arbiter failsafe, pause-never-traps-funds invariant, spending ceiling, stray token protection, two-step ownership, malicious token reentrancy defense, and 256-run principal conservation fuzzing.
- **3 live Aevum Testnet fork tests** (`contracts/test/AevumFork.t.sol`): forks `https://rpc-test.qday.info` (`Chain 44005`), validates live `tUSD8` metadata & `DOMAIN_SEPARATOR`, executes real EIP-712 `ReceiveWithAuthorization` gasless funding & milestone payouts, and executes real EIP-2612 `permit` + paused-state dispute resolution against the live `tUSD8` contract.

### 2. Frontend App & Tests

```bash
cd frontend
npm ci
npm test
npm run typecheck
npm run build
```

---

## 1-Command Live Aevum Testnet Deployment

Once `1 tQDAY` lands from the QDay Discord `/faucet <address>` command, deploy `AevumEscrow` using Foundry's encrypted keystore (never store private keys in `.env` or repo files):

```bash
cd contracts
cast wallet import aevum-deployer --interactive

WRITE_DEPLOYMENTS=1 forge script script/DeployAevum.s.sol:DeployAevum \
  --rpc-url https://rpc-test.qday.info \
  --account aevum-deployer \
  --evm-version shanghai \
  --legacy \
  --broadcast
```

Run the end-to-end 3-milestone on-chain demo lifecycle:

```bash
ESCROW_ADDRESS=<deployed-address> forge script script/DemoFlow.s.sol:DemoFlow \
  --rpc-url https://rpc-test.qday.info \
  --account aevum-deployer \
  --evm-version shanghai \
  --legacy \
  --broadcast
```

---

## Judging Rubric Mapping (Aevum Builder Challenge #1)

| Criterion | Weight | How AevumEscrow Delivers |
|---|---:|---|
| **Innovation** | 20 pts | Parameter-bound gasless EIP-3009 multi-milestone escrow with anti-tamper nonces & 7-day arbiter failsafe |
| **User Experience** | 15 pts | 3 funding rails, 1-click MetaMask Aevum network add (`0xabe5`), 3 domain presets, live EIP-712 viewer, 60s Judge Tour |
| **Technical & Aevum Integration** | 15 pts | Strict Shanghai EVM (`0` Cancun opcodes), live `tUSD8` fork tests on Chain `44005`, live RPC telemetry panel |
| **Real-World Utility** | 15 pts | Programmable stablecoin settlement for AI agent pipelines, freelance audits, and B2B SLAs + JSON audit receipts |
| **Safety, Trust & Controls** | 15 pts | Pause-never-traps-funds invariant, `<= 250 bps` arbiter cap, spending ceiling, reentrancy guard, stray-sweep isolation |
| **Demo Quality** | 10 pts | 58s HD `demo.mp4` walkthrough + live GitHub Pages app + instant 0-gas simulator + responsive desktop/mobile UX (0 console errors) |
| **Documentation** | 10 pts | MIT license, architecture diagram, 1-command deploy scripts, green CI, and printable `judge-brief.html` |

---

## Credits & License

- Built for QDay Aevum Testnet aligning with network conventions from [`qday-io/aevum-starter-kit`](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs).
- Licensed under the [MIT License](LICENSE).
