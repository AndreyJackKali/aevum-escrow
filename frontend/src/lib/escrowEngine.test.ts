import { describe, expect, it } from "vitest";
import {
  ARBITER_GRACE_PERIOD_SEC,
  DEAL_PRESETS,
  MICRO_UNIT,
  claimExpiredRefundInState,
  computeDisputeSplit,
  createDealInState,
  createInitialProtocolState,
  exportDealAuditReceipt,
  formatMicroTusd8,
  parseTusd8ToMicro,
  raiseDisputeInState,
  releaseAllRemainingInState,
  releaseMilestoneInState,
  resolveDisputeInState,
  totalLockedMicro,
} from "./escrowEngine";
import { decodeAbiString, decodeAbiUint } from "./aevum";

describe("AevumEscrow simulation engine & protocol invariants", () => {
  it("parses and formats 6-decimal tUSD8 amounts accurately", () => {
    expect(parseTusd8ToMicro("250.5")).toBe(250_500_000n);
    expect(parseTusd8ToMicro("0.000001")).toBe(1n);
    expect(formatMicroTusd8(1_250_500_000n)).toBe("1,250.50");
    expect(formatMicroTusd8(1_000_005n)).toBe("1.000005");
  });

  it("conserves 100% of principal across dispute split bps with zero dust lost", () => {
    const remaining = 400n * MICRO_UNIT + 7n; // odd wei-like micro units
    for (const feeBps of [0, 75, 150, 250]) {
      for (const recipientBps of [0, 3333, 5000, 6667, 10000]) {
        const split = computeDisputeSplit(remaining, feeBps, recipientBps);
        expect(split.recipientPayoutMicro + split.payerRefundMicro + split.arbiterFeeMicro).toBe(
          remaining
        );
      }
    }
  });

  it("rejects arbiter fee above strict 250 bps cap", () => {
    expect(() => computeDisputeSplit(100n * MICRO_UNIT, 251, 5000)).toThrow(/250 bps/);
    const state = createInitialProtocolState(1_700_000_000);
    expect(() =>
      createDealInState(state, { ...DEAL_PRESETS[0].draft, arbiterFeeBps: 300 })
    ).toThrow(/250 bps/);
  });

  it("builds valid Aevum EIP-3009 ReceiveWithAuthorization typed data bound to tUSD8", () => {
    const state = createInitialProtocolState(1_700_000_000);
    const deal = state.deals[0];
    expect(deal.fundingMode).toBe("Auth3009");
    expect(deal.authorizationNonce).toMatch(/^0x[0-9a-f]{64}$/);
    const td = deal.eip712TypedData as {
      primaryType: string;
      domain: { name: string; version: string; chainId: number; verifyingContract: string };
      message: { nonce: string; value: string };
    };
    expect(td.primaryType).toBe("ReceiveWithAuthorization");
    expect(td.domain.name).toBe("tUSD8");
    expect(td.domain.version).toBe("2");
    expect(td.domain.chainId).toBe(44005);
    expect(td.domain.verifyingContract).toBe("0x456569838f1d43009A91ebA4263147Afd7233483");
    expect(td.message.nonce).toBe(deal.authorizationNonce);
    expect(td.message.value).toBe("250000000");
  });

  it("enforces circuit-breaker safety invariant: pause blocks new deals but NEVER traps existing funds", () => {
    let state = createInitialProtocolState(1_700_000_000);
    const dealId = state.deals[0].id;
    state = { ...state, newDealsPaused: true };

    // New deals MUST fail while paused
    expect(() => createDealInState(state, DEAL_PRESETS[1].draft)).toThrow(/Circuit Breaker Active/);

    // Existing deal milestone release & completion STILL SUCCEED while paused
    state = releaseMilestoneInState(state, dealId, 0);
    expect(state.deals[0].releasedAmountMicro).toBe(50n * MICRO_UNIT);
    state = releaseAllRemainingInState(state, dealId);
    expect(state.deals[0].status).toBe("Completed");
    expect(totalLockedMicro(state)).toBe(0n);
  });

  it("supports dispute resolution and arbiter 7-day inactivity failsafe refund", () => {
    let state = createInitialProtocolState(1_700_000_000);
    const dealId = state.deals[0].id;
    state = releaseMilestoneInState(state, dealId, 0); // 200 tUSD8 left
    state = raiseDisputeInState(state, dealId, "recipient", "Scope complete");
    expect(state.deals[0].status).toBe("Disputed");

    // Branch A: Arbiter resolves 60/40
    const resolved = resolveDisputeInState(state, dealId, 6000);
    expect(resolved.deals[0].status).toBe("Resolved");
    expect(totalLockedMicro(resolved)).toBe(0n);

    // Branch B: Arbiter disappears -> failsafe unlocks after deadline + 7 days
    const beforeGrace = { ...state, currentTimeSec: state.deals[0].deadline + 3600 };
    expect(() => claimExpiredRefundInState(beforeGrace, dealId)).toThrow(/grace period/);

    const afterGrace = {
      ...state,
      currentTimeSec: state.deals[0].deadline + ARBITER_GRACE_PERIOD_SEC + 1,
    };
    const refunded = claimExpiredRefundInState(afterGrace, dealId);
    expect(refunded.deals[0].status).toBe("Refunded");
    expect(totalLockedMicro(refunded)).toBe(0n);
  });

  it("enforces per-deal spending ceiling and exports structured audit receipt JSON", () => {
    const state = {
      ...createInitialProtocolState(1_700_000_000),
      maxDealAmountMicro: 100n * MICRO_UNIT,
    };
    expect(() => createDealInState(state, DEAL_PRESETS[1].draft)).toThrow(/spending ceiling/);

    const receiptJson = exportDealAuditReceipt(state.deals[0]);
    const parsed = JSON.parse(receiptJson);
    expect(parsed.schema).toBe("aevum-escrow-audit-receipt/v1");
    expect(parsed.network.chainId).toBe(44005);
    expect(parsed.deal.milestones).toHaveLength(3);
  });

  it("decodes ABI-encoded RPC strings and uints", () => {
    // ABI encoding of "tUSD8"
    const tusd8Hex =
      "0x" +
      "0000000000000000000000000000000000000000000000000000000000000020" +
      "0000000000000000000000000000000000000000000000000000000000000005" +
      "7455534438000000000000000000000000000000000000000000000000000000";
    expect(decodeAbiString(tusd8Hex)).toBe("tUSD8");
    expect(decodeAbiUint("0xabe5")).toBe(44005n);
  });
});
