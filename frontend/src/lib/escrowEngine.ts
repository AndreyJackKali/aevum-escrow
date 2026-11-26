import { AEVUM_CONFIG } from "./aevum";

export const MICRO_UNIT = 1_000_000n; // tUSD8 has 6 decimals
export const BPS_DENOMINATOR = 10_000n;
export const MAX_ARBITER_FEE_BPS = 250; // 2.50% protocol cap
export const MAX_MILESTONES = 20;
export const ARBITER_GRACE_PERIOD_SEC = 7 * 24 * 3600;
export const MIN_DEAL_CEILING_MICRO = 1_000_000n;

export type FundingMode = "Auth3009" | "Permit2612" | "Standard";
export type DealStatus = "Active" | "Completed" | "Disputed" | "Resolved" | "Refunded";

export interface MilestoneItem {
  id: number;
  label: string;
  descriptionHash: string;
  amountMicro: bigint;
  released: boolean;
  releasedAt?: number;
}

export interface TimelineEvent {
  timestamp: number;
  type:
    | "DealCreated"
    | "MilestoneReleased"
    | "DealCompleted"
    | "DisputeRaised"
    | "DisputeResolved"
    | "ExpiredRefundClaimed";
  actor: string;
  summary: string;
}

export interface ResolutionOutcome {
  recipientBps: number;
  recipientPayoutMicro: bigint;
  payerRefundMicro: bigint;
  arbiterFeeMicro: bigint;
  resolvedAt: number;
}

export interface EscrowDeal {
  id: number;
  title: string;
  dealSalt: string;
  payer: string;
  recipient: string;
  arbiter: string;
  fundingMode: FundingMode;
  status: DealStatus;
  createdAt: number;
  deadline: number;
  arbiterFeeBps: number;
  totalAmountMicro: bigint;
  releasedAmountMicro: bigint;
  milestones: MilestoneItem[];
  disputeReason?: string;
  resolution?: ResolutionOutcome;
  authorizationNonce?: string;
  eip712TypedData?: Record<string, unknown>;
  simulatedSignature?: string;
  events: TimelineEvent[];
}

export interface ProtocolState {
  newDealsPaused: boolean;
  maxDealAmountMicro: bigint;
  currentTimeSec: number;
  nextDealId: number;
  deals: EscrowDeal[];
}

export interface CreateDealDraft {
  title: string;
  payer: string;
  recipient: string;
  arbiter: string;
  fundingMode: FundingMode;
  deadlineHours: number;
  arbiterFeeBps: number;
  milestones: Array<{ label: string; amountUsd: string }>;
}

export interface DealPreset {
  id: string;
  name: string;
  badge: string;
  summary: string;
  draft: CreateDealDraft;
}

export const DEAL_PRESETS: DealPreset[] = [
  {
    id: "ai-agent-pipeline",
    name: "AI Agent Research Pipeline",
    badge: "Gasless EIP-3009",
    summary: "Autonomous agent paid across 3 verifiable checkpoints with 0 tQDAY required from the payer.",
    draft: {
      title: "AI Agent On-Chain Risk Audit Pipeline",
      payer: "0x5C7852265dAC8d322d761ca5308D18986CCAb32C",
      recipient: "0x8A91bF4c02D3E780912B4A65fC90472E118aE210",
      arbiter: "0x3F40eD9A2185c1B77a42C9E0018b3A6dC9284F11",
      fundingMode: "Auth3009",
      deadlineHours: 72,
      arbiterFeeBps: 150,
      milestones: [
        { label: "M1: Data Ingest & Bytecode Scan", amountUsd: "50.00" },
        { label: "M2: Invariant Fuzz & Shanghai Check", amountUsd: "120.00" },
        { label: "M3: Signed Risk Report Delivery", amountUsd: "80.00" },
      ],
    },
  },
  {
    id: "freelance-audit",
    name: "Smart Contract Security Review",
    badge: "1-Tx EIP-2612 Permit",
    summary: "Single-transaction permit funding with progressive release and capped 2.00% arbitration.",
    draft: {
      title: "Shanghai EVM Audit & Threat Model",
      payer: "0x5C7852265dAC8d322d761ca5308D18986CCAb32C",
      recipient: "0x91D0e3F4c22B8a50C76E1A490b33F1D8820E77c4",
      arbiter: "0x3F40eD9A2185c1B77a42C9E0018b3A6dC9284F11",
      fundingMode: "Permit2612",
      deadlineHours: 120,
      arbiterFeeBps: 200,
      milestones: [
        { label: "M1: Threat Model & Spec Review", amountUsd: "300.00" },
        { label: "M2: Findings & PoC Delivery", amountUsd: "600.00" },
        { label: "M3: Fix Verification Sign-Off", amountUsd: "300.00" },
      ],
    },
  },
  {
    id: "b2b-settlement",
    name: "Cross-Border B2B API Settlement",
    badge: "Standard ERC-20",
    summary: "Deterministic stablecoin escrow for B2B vendor deliverables with automatic deadline refund.",
    draft: {
      title: "Q4 Liquidity Data Feed SLA Escrow",
      payer: "0x5C7852265dAC8d322d761ca5308D18986CCAb32C",
      recipient: "0x77b2C90e44A10dE52F3891a2B0E4c881A5509F22",
      arbiter: "0x3F40eD9A2185c1B77a42C9E0018b3A6dC9284F11",
      fundingMode: "Standard",
      deadlineHours: 48,
      arbiterFeeBps: 100,
      milestones: [
        { label: "M1: API Uptime Verification (99.9%)", amountUsd: "250.00" },
        { label: "M2: Final Monthly Reconciliation", amountUsd: "250.00" },
      ],
    },
  },
];

// Deterministic non-cryptographic 64-hex hash for pure client-side preview (mirrors keccak256 shape)
export function deterministicBytes32(input: string): string {
  let h1 = 0x811c9dc5n;
  let h2 = 0xcbf29ce484222325n;
  let h3 = 0x9e3779b97f4a7c15n;
  let h4 = 0xbf58476d1ce4e5b9n;
  const mask64 = (1n << 64n) - 1n;
  for (let i = 0; i < input.length; i++) {
    const ch = BigInt(input.charCodeAt(i));
    h1 = ((h1 ^ ch) * 0x100000001b3n) & mask64;
    h2 = ((h2 + ch * 0x100000001b3n) ^ (h1 >> 7n)) & mask64;
    h3 = ((h3 ^ (ch + BigInt(i))) * 0x94d049bb133111ebn) & mask64;
    h4 = ((h4 + h3) ^ (h2 << 3n)) & mask64;
  }
  const part = (n: bigint) => n.toString(16).padStart(16, "0");
  return `0x${part(h1)}${part(h2)}${part(h3)}${part(h4)}`;
}

export function parseTusd8ToMicro(value: string): bigint {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,6})?$/.test(trimmed)) {
    throw new Error(`Invalid tUSD8 amount "${value}". Use up to 6 decimals.`);
  }
  const [whole, frac = ""] = trimmed.split(".");
  const padded = frac.padEnd(6, "0");
  return BigInt(whole) * MICRO_UNIT + BigInt(padded);
}

export function formatMicroTusd8(micro: bigint): string {
  const negative = micro < 0n;
  const abs = negative ? -micro : micro;
  const whole = abs / MICRO_UNIT;
  const frac = (abs % MICRO_UNIT).toString().padStart(6, "0");
  const trimmedFrac = frac.replace(/0+$/, "");
  const displayFrac = trimmedFrac.length < 2 ? frac.slice(0, 2) : trimmedFrac;
  const wholeFormatted = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${negative ? "-" : ""}${wholeFormatted}.${displayFrac}`;
}

export function computeDisputeSplit(
  remainingMicro: bigint,
  arbiterFeeBps: number,
  recipientBps: number
): { recipientPayoutMicro: bigint; payerRefundMicro: bigint; arbiterFeeMicro: bigint } {
  if (arbiterFeeBps < 0 || arbiterFeeBps > MAX_ARBITER_FEE_BPS) {
    throw new Error(`Arbiter fee ${arbiterFeeBps} bps exceeds protocol cap (${MAX_ARBITER_FEE_BPS} bps).`);
  }
  if (recipientBps < 0 || recipientBps > 10_000) {
    throw new Error("Recipient split must be between 0 and 10,000 bps.");
  }
  const arbiterFeeMicro = (remainingMicro * BigInt(arbiterFeeBps)) / BPS_DENOMINATOR;
  const distributable = remainingMicro - arbiterFeeMicro;
  const recipientPayoutMicro = (distributable * BigInt(recipientBps)) / BPS_DENOMINATOR;
  const payerRefundMicro = distributable - recipientPayoutMicro;
  return { recipientPayoutMicro, payerRefundMicro, arbiterFeeMicro };
}

export function buildEip712Payload(params: {
  fundingMode: FundingMode;
  escrowAddress: string;
  payer: string;
  recipient: string;
  arbiter: string;
  deadline: number;
  arbiterFeeBps: number;
  totalAmountMicro: bigint;
  dealSalt: string;
  milestonesHash: string;
  validBefore: number;
}): { nonce: string; typedData: Record<string, unknown> } {
  const nonce = deterministicBytes32(
    [
      params.escrowAddress.toLowerCase(),
      AEVUM_CONFIG.chainId,
      params.dealSalt,
      params.payer.toLowerCase(),
      params.recipient.toLowerCase(),
      params.arbiter.toLowerCase(),
      params.deadline,
      params.arbiterFeeBps,
      params.milestonesHash,
    ].join("|")
  );

  const domain = {
    name: AEVUM_CONFIG.tusd8Domain.name,
    version: AEVUM_CONFIG.tusd8Domain.version,
    chainId: AEVUM_CONFIG.chainId,
    verifyingContract: AEVUM_CONFIG.contracts.tusd8,
  };

  if (params.fundingMode === "Permit2612") {
    return {
      nonce,
      typedData: {
        domain,
        primaryType: "Permit",
        types: {
          Permit: [
            { name: "owner", type: "address" },
            { name: "spender", type: "address" },
            { name: "value", type: "uint256" },
            { name: "nonce", type: "uint256" },
            { name: "deadline", type: "uint256" },
          ],
        },
        message: {
          owner: params.payer,
          spender: params.escrowAddress,
          value: params.totalAmountMicro.toString(),
          nonce: "0",
          deadline: params.validBefore.toString(),
        },
      },
    };
  }

  return {
    nonce,
    typedData: {
      domain,
      primaryType: "ReceiveWithAuthorization",
      types: {
        ReceiveWithAuthorization: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "validAfter", type: "uint256" },
          { name: "validBefore", type: "uint256" },
          { name: "nonce", type: "bytes32" },
        ],
      },
      message: {
        from: params.payer,
        to: params.escrowAddress,
        value: params.totalAmountMicro.toString(),
        validAfter: "0",
        validBefore: params.validBefore.toString(),
        nonce,
      },
    },
  };
}

export function createInitialProtocolState(nowSec = Math.floor(Date.now() / 1000)): ProtocolState {
  const base: ProtocolState = {
    newDealsPaused: false,
    maxDealAmountMicro: 1_000_000n * MICRO_UNIT,
    currentTimeSec: nowSec,
    nextDealId: 1,
    deals: [],
  };
  return createDealInState(base, DEAL_PRESETS[0].draft).state;
}

export function totalLockedMicro(state: ProtocolState): bigint {
  return state.deals.reduce((sum, d) => {
    if (d.status === "Active" || d.status === "Disputed") {
      return sum + (d.totalAmountMicro - d.releasedAmountMicro);
    }
    return sum;
  }, 0n);
}

export function createDealInState(
  state: ProtocolState,
  draft: CreateDealDraft,
  escrowAddress = "0xAevumEscrowPreview00000000000000000044005"
): { state: ProtocolState; deal: EscrowDeal } {
  if (state.newDealsPaused) {
    throw new Error(
      "Circuit Breaker Active: newDealsPaused == true. New deals are halted while existing deals remain 100% settleable and refundable."
    );
  }
  const p = draft.payer.trim();
  const r = draft.recipient.trim();
  const a = draft.arbiter.trim();
  if (!p || !r || !a) throw new Error("Payer, recipient, and arbiter addresses are required.");
  if (
    p.toLowerCase() === r.toLowerCase() ||
    p.toLowerCase() === a.toLowerCase() ||
    r.toLowerCase() === a.toLowerCase()
  ) {
    throw new Error("Payer, recipient, and arbiter must be 3 distinct addresses.");
  }
  if (draft.arbiterFeeBps < 0 || draft.arbiterFeeBps > MAX_ARBITER_FEE_BPS) {
    throw new Error(`Arbiter fee (${draft.arbiterFeeBps} bps) exceeds strict 250 bps (2.50%) cap.`);
  }
  if (draft.deadlineHours <= 0) {
    throw new Error("Deadline must be in the future.");
  }
  if (draft.milestones.length === 0 || draft.milestones.length > MAX_MILESTONES) {
    throw new Error(`Milestone count must be between 1 and ${MAX_MILESTONES}.`);
  }

  let total = 0n;
  const milestones: MilestoneItem[] = draft.milestones.map((m, idx) => {
    const amt = parseTusd8ToMicro(m.amountUsd);
    if (amt <= 0n) throw new Error(`Milestone #${idx + 1} amount must be greater than 0.`);
    total += amt;
    return {
      id: idx,
      label: m.label.trim() || `Milestone ${idx + 1}`,
      descriptionHash: deterministicBytes32(`${draft.title}|${idx}|${m.label}`),
      amountMicro: amt,
      released: false,
    };
  });

  if (total > state.maxDealAmountMicro) {
    throw new Error(
      `Deal total (${formatMicroTusd8(total)} tUSD8) exceeds protocol spending ceiling (${formatMicroTusd8(state.maxDealAmountMicro)} tUSD8).`
    );
  }

  const dealId = state.nextDealId;
  const dealSalt = deterministicBytes32(`deal-${dealId}-${draft.title}-${state.currentTimeSec}`);
  const milestonesHash = deterministicBytes32(
    milestones.map((m) => `${m.descriptionHash}:${m.amountMicro.toString()}`).join("|")
  );
  const deadline = state.currentTimeSec + Math.round(draft.deadlineHours * 3600);
  const validBefore = state.currentTimeSec + 3600;

  const eip712 =
    draft.fundingMode === "Standard"
      ? undefined
      : buildEip712Payload({
          fundingMode: draft.fundingMode,
          escrowAddress,
          payer: p,
          recipient: r,
          arbiter: a,
          deadline,
          arbiterFeeBps: draft.arbiterFeeBps,
          totalAmountMicro: total,
          dealSalt,
          milestonesHash,
          validBefore,
        });

  const sigSeed = eip712 ? deterministicBytes32(`sig|${eip712.nonce}`) : undefined;
  const simulatedSignature = sigSeed ? `${sigSeed}${sigSeed.slice(2)}1b` : undefined;

  const deal: EscrowDeal = {
    id: dealId,
    title: draft.title.trim() || `Escrow Deal #${dealId}`,
    dealSalt,
    payer: p,
    recipient: r,
    arbiter: a,
    fundingMode: draft.fundingMode,
    status: "Active",
    createdAt: state.currentTimeSec,
    deadline,
    arbiterFeeBps: draft.arbiterFeeBps,
    totalAmountMicro: total,
    releasedAmountMicro: 0n,
    milestones,
    authorizationNonce: eip712?.nonce,
    eip712TypedData: eip712?.typedData,
    simulatedSignature,
    events: [
      {
        timestamp: state.currentTimeSec,
        type: "DealCreated",
        actor: draft.fundingMode === "Auth3009" ? "Relayer (0 gas for Payer)" : p,
        summary: `Funded ${formatMicroTusd8(total)} tUSD8 via ${draft.fundingMode} across ${milestones.length} milestones.`,
      },
    ],
  };

  return {
    deal,
    state: {
      ...state,
      nextDealId: dealId + 1,
      deals: [deal, ...state.deals],
    },
  };
}

export function releaseMilestoneInState(
  state: ProtocolState,
  dealId: number,
  milestoneIndex: number
): ProtocolState {
  // NOTE: Intentionally NOT gated by state.newDealsPaused (Safety Invariant)
  return {
    ...state,
    deals: state.deals.map((d) => {
      if (d.id !== dealId) return d;
      if (d.status !== "Active") throw new Error("Only Active deals can release milestones.");
      const target = d.milestones[milestoneIndex];
      if (!target) throw new Error("Milestone index out of bounds.");
      if (target.released) throw new Error("Milestone already released.");

      const milestones = d.milestones.map((m, idx) =>
        idx === milestoneIndex ? { ...m, released: true, releasedAt: state.currentTimeSec } : m
      );
      const releasedAmountMicro = d.releasedAmountMicro + target.amountMicro;
      const completed = releasedAmountMicro === d.totalAmountMicro;
      const events: TimelineEvent[] = [
        ...d.events,
        {
          timestamp: state.currentTimeSec,
          type: "MilestoneReleased",
          actor: d.payer,
          summary: `Released "${target.label}" (${formatMicroTusd8(target.amountMicro)} tUSD8) to recipient.`,
        },
      ];
      if (completed) {
        events.push({
          timestamp: state.currentTimeSec,
          type: "DealCompleted",
          actor: d.payer,
          summary: `All ${formatMicroTusd8(d.totalAmountMicro)} tUSD8 settled. Escrow completed.`,
        });
      }
      return {
        ...d,
        milestones,
        releasedAmountMicro,
        status: completed ? "Completed" : "Active",
        events,
      };
    }),
  };
}

export function releaseAllRemainingInState(state: ProtocolState, dealId: number): ProtocolState {
  return {
    ...state,
    deals: state.deals.map((d) => {
      if (d.id !== dealId) return d;
      if (d.status !== "Active") throw new Error("Only Active deals can release milestones.");
      const remaining = d.totalAmountMicro - d.releasedAmountMicro;
      if (remaining <= 0n) throw new Error("No remaining balance to release.");

      const milestones = d.milestones.map((m) =>
        m.released ? m : { ...m, released: true, releasedAt: state.currentTimeSec }
      );
      return {
        ...d,
        milestones,
        releasedAmountMicro: d.totalAmountMicro,
        status: "Completed",
        events: [
          ...d.events,
          {
            timestamp: state.currentTimeSec,
            type: "DealCompleted",
            actor: d.payer,
            summary: `Released remaining ${formatMicroTusd8(remaining)} tUSD8. Deal completed.`,
          },
        ],
      };
    }),
  };
}

export function raiseDisputeInState(
  state: ProtocolState,
  dealId: number,
  actor: "payer" | "recipient",
  reason: string
): ProtocolState {
  return {
    ...state,
    deals: state.deals.map((d) => {
      if (d.id !== dealId) return d;
      if (d.status !== "Active") throw new Error("Only Active deals can be disputed.");
      const remaining = d.totalAmountMicro - d.releasedAmountMicro;
      if (remaining <= 0n) throw new Error("No remaining balance to dispute.");
      const actorAddr = actor === "payer" ? d.payer : d.recipient;
      const cleanReason = reason.trim() || "Deliverable scope disagreement";
      return {
        ...d,
        status: "Disputed",
        disputeReason: cleanReason,
        events: [
          ...d.events,
          {
            timestamp: state.currentTimeSec,
            type: "DisputeRaised",
            actor: actorAddr,
            summary: `Dispute raised by ${actor}: "${cleanReason}" (${formatMicroTusd8(remaining)} tUSD8 locked for arbiter).`,
          },
        ],
      };
    }),
  };
}

export function resolveDisputeInState(
  state: ProtocolState,
  dealId: number,
  recipientBps: number
): ProtocolState {
  return {
    ...state,
    deals: state.deals.map((d) => {
      if (d.id !== dealId) return d;
      if (d.status !== "Disputed") throw new Error("Only Disputed deals can be resolved.");
      const remaining = d.totalAmountMicro - d.releasedAmountMicro;
      const split = computeDisputeSplit(remaining, d.arbiterFeeBps, recipientBps);
      return {
        ...d,
        status: "Resolved",
        releasedAmountMicro: d.totalAmountMicro,
        resolution: {
          recipientBps,
          ...split,
          resolvedAt: state.currentTimeSec,
        },
        events: [
          ...d.events,
          {
            timestamp: state.currentTimeSec,
            type: "DisputeResolved",
            actor: d.arbiter,
            summary: `Resolved ${(recipientBps / 100).toFixed(1)}% recipient (${formatMicroTusd8(split.recipientPayoutMicro)} tUSD8), payer refund ${formatMicroTusd8(split.payerRefundMicro)} tUSD8, arbiter fee ${formatMicroTusd8(split.arbiterFeeMicro)} tUSD8.`,
          },
        ],
      };
    }),
  };
}

export function claimExpiredRefundInState(state: ProtocolState, dealId: number): ProtocolState {
  return {
    ...state,
    deals: state.deals.map((d) => {
      if (d.id !== dealId) return d;
      if (d.status === "Active") {
        if (state.currentTimeSec <= d.deadline) {
          throw new Error("Deadline not reached yet.");
        }
      } else if (d.status === "Disputed") {
        const failsafe = d.deadline + ARBITER_GRACE_PERIOD_SEC;
        if (state.currentTimeSec <= failsafe) {
          throw new Error("Arbiter 7-day grace period has not expired yet.");
        }
      } else {
        throw new Error("Deal is not eligible for an expired refund.");
      }

      const remaining = d.totalAmountMicro - d.releasedAmountMicro;
      if (remaining <= 0n) throw new Error("No remaining balance.");
      return {
        ...d,
        status: "Refunded",
        releasedAmountMicro: d.totalAmountMicro,
        events: [
          ...d.events,
          {
            timestamp: state.currentTimeSec,
            type: "ExpiredRefundClaimed",
            actor: d.payer,
            summary: `Automatic deadline refund: ${formatMicroTusd8(remaining)} tUSD8 returned strictly to payer.`,
          },
        ],
      };
    }),
  };
}

export function exportDealAuditReceipt(deal: EscrowDeal): string {
  const payload = {
    schema: "aevum-escrow-audit-receipt/v1",
    exportedAt: new Date().toISOString(),
    network: {
      name: AEVUM_CONFIG.networkName,
      chainId: AEVUM_CONFIG.chainId,
      evmVersion: AEVUM_CONFIG.evmVersion,
      tusd8: AEVUM_CONFIG.contracts.tusd8,
      domainSeparator: AEVUM_CONFIG.tusd8Domain.domainSeparator,
    },
    deal: {
      id: deal.id,
      title: deal.title,
      dealSalt: deal.dealSalt,
      status: deal.status,
      fundingMode: deal.fundingMode,
      payer: deal.payer,
      recipient: deal.recipient,
      arbiter: deal.arbiter,
      arbiterFeeBps: deal.arbiterFeeBps,
      createdAt: deal.createdAt,
      deadline: deal.deadline,
      totalAmountTusd8: formatMicroTusd8(deal.totalAmountMicro),
      totalAmountMicro: deal.totalAmountMicro.toString(),
      releasedAmountTusd8: formatMicroTusd8(deal.releasedAmountMicro),
      remainingAmountMicro: (deal.totalAmountMicro - deal.releasedAmountMicro).toString(),
      authorizationNonce: deal.authorizationNonce ?? null,
      milestones: deal.milestones.map((m) => ({
        index: m.id,
        label: m.label,
        descriptionHash: m.descriptionHash,
        amountTusd8: formatMicroTusd8(m.amountMicro),
        amountMicro: m.amountMicro.toString(),
        released: m.released,
      })),
      disputeReason: deal.disputeReason ?? null,
      resolution: deal.resolution
        ? {
            recipientBps: deal.resolution.recipientBps,
            recipientPayoutMicro: deal.resolution.recipientPayoutMicro.toString(),
            payerRefundMicro: deal.resolution.payerRefundMicro.toString(),
            arbiterFeeMicro: deal.resolution.arbiterFeeMicro.toString(),
            resolvedAt: deal.resolution.resolvedAt,
          }
        : null,
      eip712TypedData: deal.eip712TypedData ?? null,
      events: deal.events,
    },
  };
  return JSON.stringify(payload, null, 2);
}
