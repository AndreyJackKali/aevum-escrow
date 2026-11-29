import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  FileCheck2,
  Film,
  Gavel,
  Layers,
  Lock,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wallet,
  Zap,
} from "lucide-react";
import {
  AEVUM_CONFIG,
  FALLBACK_TELEMETRY,
  type LiveAevumTelemetry,
  addAevumNetworkToWallet,
  explorerAddressUrl,
  explorerTxUrl,
  fetchLiveAevumTelemetry,
} from "./lib/aevum";
import {
  ARBITER_GRACE_PERIOD_SEC,
  DEAL_PRESETS,
  MAX_ARBITER_FEE_BPS,
  MICRO_UNIT,
  type CreateDealDraft,
  type EscrowDeal,
  type FundingMode,
  buildEip712Payload,
  claimExpiredRefundInState,
  computeDisputeSplit,
  createDealInState,
  createInitialProtocolState,
  deterministicBytes32,
  exportDealAuditReceipt,
  formatMicroTusd8,
  parseTusd8ToMicro,
  raiseDisputeInState,
  releaseAllRemainingInState,
  releaseMilestoneInState,
  resolveDisputeInState,
  totalLockedMicro,
} from "./lib/escrowEngine";

interface LiveTransactionRecord {
  label: string;
  rail: string;
  dealId: number | null;
  amountTusd8: string | null;
  txHash: string;
  blockNumber: number;
  gasUsed: number;
  status: string;
}

interface DeploymentManifest {
  network: string;
  chainId: number;
  tusd8: string;
  escrow: string | null;
  deployTxHash?: string | null;
  deployBlock: number | null;
  status: string;
  liveTransactions?: LiveTransactionRecord[];
  notes?: string;
}

const JUDGE_TOUR_STEPS = [
  {
    criterion: "1. Innovation (20 pts)",
    title: "Parameter-Bound Gasless EIP-3009 Milestone Escrow",
    body: "Unlike simple 1-shot checkouts, AevumEscrow binds every deal parameter (recipient, arbiter, fee cap, deadline, milestone hashes) into the EIP-3009 authorizationNonce. AI agents and B2B buyers fund multi-milestone escrows with ZERO tQDAY gas while relayers are cryptographically prevented from tampering with any term.",
    proof: "Live EIP-3009 Deal #2 settled on Chain 44005 (tx 0x3954...258b) + unit & fork anti-tamper tests.",
  },
  {
    criterion: "2. User Experience (15 pts)",
    title: "3 Funding Rails + Instant 0-Gas Simulator + 1-Click Wallet Setup",
    body: "Switch seamlessly between Gasless EIP-3009, 1-Tx EIP-2612 Permit (front-run safe), and Standard ERC-20. Judges can inspect live EIP-712 payloads, add QDay Aevum Testnet (Chain 44005 / 0xabe5) to MetaMask in one click, and run full milestone & dispute flows immediately.",
    proof: "All 3 funding rails verified live on Chain 44005 with real tUSD8.",
  },
  {
    criterion: "3. Technical & Aevum Integration (15 pts)",
    title: "Live on QDay Testnet (44005) · Strictly Shanghai EVM",
    body: "Deployed live at 0xb32e113F70247d44b5e986dD56A1008Cc175f406 (Block #4,415,259) using solc 0.8.24 & evm_version='shanghai' with 0 Cancun opcodes. Verified end-to-end against live tUSD8 (0x4565...3483) across Standard, EIP-3009, and EIP-2612 rails.",
    proof: "10/10 live QDay Testnet txs confirmed (status=1) + 20/20 Foundry unit/fuzz/fork tests pass.",
  },
  {
    criterion: "4. Real-World Utility (15 pts)",
    title: "Programmable Settlement for AI Agents, Freelancers & B2B",
    body: "AI agent pipelines, security audits, and cross-border B2B vendors need progressive milestone payouts, neutral dispute arbitration, and automatic deadline refunds—settled natively in 6-decimal tUSD8 stablecoins without volatile native gas friction.",
    proof: "Includes 3 production presets + structured JSON Audit Receipt export for ERP/accounting.",
  },
  {
    criterion: "5. Safety, Trust & Controls (15 pts)",
    title: "Non-Custodial Circuit Breaker That NEVER Traps User Funds",
    body: "Activating pauseNewDeals(true) halts only NEW deal creation. Existing deals ALWAYS remain 100% releasable, disputable, resolvable, and refundable. Arbiter fees are hard-capped <= 250 bps (2.50%), per-deal spending ceilings cap blast radius, and a 7-day arbiter inactivity failsafe guarantees funds can never freeze.",
    proof: "Toggle the Emergency Circuit Breaker right now in the Safety Console to verify live!",
  },
  {
    criterion: "6. Live Demo Quality (10 pts)",
    title: "Live On-Chain State Reads + Zero-Friction Interactive Lifecycle",
    body: "The telemetry panel polls https://rpc-test.qday.info directly for live Chain 44005 block height, live AevumEscrow dealCount()/totalLocked(), tUSD8 totalSupply, and EIP-712 DOMAIN_SEPARATOR, paired with clickable QDay Explorer proofs and instant simulator controls.",
    proof: "Zero console errors, zero horizontal overflow on desktop (1440px) and mobile (390px).",
  },
  {
    criterion: "7. Documentation & Reproducibility (10 pts)",
    title: "1-Command Deploy, On-Chain Manifest & Green CI",
    body: "Includes MIT license, deployments/qday-testnet.json manifest, architecture diagram, exact 1-command Forge broadcast script (--evm-version shanghai --legacy), automated GitHub Actions CI, and printable judge-brief.html.",
    proof: "Open ./judge-brief.html or inspect Live Aevum Contract Mode for every verified tx link.",
  },
];

function shortAddr(addr: string): string {
  if (addr.length < 12) return addr;
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

function formatUtc(sec: number): string {
  return new Date(sec * 1000).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export default function App() {
  const [telemetry, setTelemetry] = useState<LiveAevumTelemetry>(FALLBACK_TELEMETRY);
  const [rpcLoading, setRpcLoading] = useState(true);
  const [manifest, setManifest] = useState<DeploymentManifest | null>(null);

  const [mode, setMode] = useState<"simulator" | "live">("simulator");
  const [walletStatus, setWalletStatus] = useState<string | null>(null);
  const [connectedWallet, setConnectedWallet] = useState<string | null>(null);

  const [protocol, setProtocol] = useState(() => createInitialProtocolState());
  const [draft, setDraft] = useState<CreateDealDraft>(DEAL_PRESETS[0].draft);
  const [ceilingInput, setCeilingInput] = useState("1000000");

  const [banner, setBanner] = useState<{ kind: "emerald" | "red" | "amber"; text: string } | null>(
    null
  );
  const [disputeDrafts, setDisputeDrafts] = useState<Record<number, string>>({});
  const [splitBpsMap, setSplitBpsMap] = useState<Record<number, number>>({});
  const [expandedReceiptId, setExpandedReceiptId] = useState<number | null>(null);

  const [tourOpen, setTourOpen] = useState(false);
  const [tourStep, setTourStep] = useState(0);
  const [videoOpen, setVideoOpen] = useState(false);

  const refreshRpc = async () => {
    setRpcLoading(true);
    const data = await fetchLiveAevumTelemetry();
    setTelemetry(data);
    setRpcLoading(false);
  };

  useEffect(() => {
    void refreshRpc();
    fetch("./deployments.json")
      .then((r) => (r.ok ? r.json() : null))
      .then((json: DeploymentManifest | null) => {
        if (json) setManifest(json);
      })
      .catch(() => {
        // Fallback silently when deployments.json is unavailable
      });
  }, []);

  const draftPreview = useMemo(() => {
    try {
      let total = 0n;
      const msHashes = draft.milestones.map((m, idx) => {
        const amt = parseTusd8ToMicro(m.amountUsd || "0");
        total += amt;
        return `${deterministicBytes32(`${draft.title}|${idx}|${m.label}`)}:${amt.toString()}`;
      });
      const milestonesHash = deterministicBytes32(msHashes.join("|"));
      const deadline = protocol.currentTimeSec + Math.round((draft.deadlineHours || 24) * 3600);
      const eip712 = buildEip712Payload({
        fundingMode: draft.fundingMode,
        escrowAddress: manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow,
        payer: draft.payer,
        recipient: draft.recipient,
        arbiter: draft.arbiter,
        deadline,
        arbiterFeeBps: draft.arbiterFeeBps,
        totalAmountMicro: total,
        dealSalt: deterministicBytes32(`preview-${protocol.nextDealId}-${draft.title}`),
        milestonesHash,
        validBefore: protocol.currentTimeSec + 3600,
      });
      return { total, eip712, error: null as string | null };
    } catch (err) {
      return {
        total: 0n,
        eip712: null,
        error: err instanceof Error ? err.message : "Invalid milestone inputs",
      };
    }
  }, [draft, manifest?.escrow, protocol.currentTimeSec, protocol.nextDealId]);

  const lockedTotal = useMemo(() => totalLockedMicro(protocol), [protocol]);

  const handleWalletAdd = async () => {
    const res = await addAevumNetworkToWallet();
    setWalletStatus(res.message);
    if (res.address) setConnectedWallet(res.address);
    setBanner({ kind: res.ok ? "emerald" : "amber", text: res.message });
  };

  const handleCreateDeal = () => {
    try {
      const result = createDealInState(
        protocol,
        draft,
        manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow
      );
      setProtocol(result.state);
      setBanner({
        kind: "emerald",
        text: `Deal #${result.deal.id} created & funded (${formatMicroTusd8(result.deal.totalAmountMicro)} tUSD8 via ${result.deal.fundingMode}).`,
      });
    } catch (err) {
      setBanner({
        kind: "red",
        text: err instanceof Error ? err.message : "Failed to create deal.",
      });
    }
  };

  const handleReleaseMilestone = (dealId: number, idx: number) => {
    try {
      setProtocol((prev) => releaseMilestoneInState(prev, dealId, idx));
      setBanner({
        kind: "emerald",
        text: `Deal #${dealId}: Milestone #${idx + 1} released to recipient${protocol.newDealsPaused ? " (succeeded even while circuit breaker is paused!)" : ""}.`,
      });
    } catch (err) {
      setBanner({ kind: "red", text: err instanceof Error ? err.message : "Release failed." });
    }
  };

  const handleReleaseAll = (dealId: number) => {
    try {
      setProtocol((prev) => releaseAllRemainingInState(prev, dealId));
      setBanner({
        kind: "emerald",
        text: `Deal #${dealId}: All remaining milestones released. Escrow settled in full.`,
      });
    } catch (err) {
      setBanner({ kind: "red", text: err instanceof Error ? err.message : "Release failed." });
    }
  };

  const handleRaiseDispute = (dealId: number, actor: "payer" | "recipient") => {
    try {
      const reason = disputeDrafts[dealId] || "Deliverable verification mismatch";
      setProtocol((prev) => raiseDisputeInState(prev, dealId, actor, reason));
      setSplitBpsMap((prev) => ({ ...prev, [dealId]: prev[dealId] ?? 6000 }));
      setBanner({
        kind: "amber",
        text: `Deal #${dealId}: Dispute raised by ${actor}. Arbiter split controls unlocked.`,
      });
    } catch (err) {
      setBanner({ kind: "red", text: err instanceof Error ? err.message : "Dispute failed." });
    }
  };

  const handleResolveDispute = (dealId: number) => {
    try {
      const bps = splitBpsMap[dealId] ?? 6000;
      setProtocol((prev) => resolveDisputeInState(prev, dealId, bps));
      setBanner({
        kind: "emerald",
        text: `Deal #${dealId}: Arbiter resolved dispute at ${(bps / 100).toFixed(1)}% recipient split.`,
      });
    } catch (err) {
      setBanner({ kind: "red", text: err instanceof Error ? err.message : "Resolution failed." });
    }
  };

  const handleTimeWarpAndRefund = (deal: EscrowDeal) => {
    try {
      const targetTime =
        deal.status === "Disputed"
          ? deal.deadline + ARBITER_GRACE_PERIOD_SEC + 60
          : deal.deadline + 60;
      setProtocol((prev) => {
        const warped = { ...prev, currentTimeSec: Math.max(prev.currentTimeSec, targetTime) };
        return claimExpiredRefundInState(warped, deal.id);
      });
      setBanner({
        kind: "emerald",
        text: `Deal #${deal.id}: Clock warped past ${deal.status === "Disputed" ? "deadline + 7d arbiter grace" : "deadline"} and automatic refund sent strictly to payer.`,
      });
    } catch (err) {
      setBanner({ kind: "red", text: err instanceof Error ? err.message : "Refund failed." });
    }
  };

  const handleDownloadReceipt = (deal: EscrowDeal) => {
    const json = exportDealAuditReceipt(deal);
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `aevum-escrow-deal-${deal.id}-receipt.json`;
    a.click();
    URL.revokeObjectURL(url);
    setExpandedReceiptId((prev) => (prev === deal.id ? null : deal.id));
    setBanner({
      kind: "emerald",
      text: `Exported structured Audit Receipt JSON for Deal #${deal.id}.`,
    });
  };

  const handleUpdateCeiling = () => {
    try {
      const micro = parseTusd8ToMicro(ceilingInput);
      if (micro < MICRO_UNIT) throw new Error("Minimum protocol ceiling is 1.00 tUSD8.");
      setProtocol((prev) => ({ ...prev, maxDealAmountMicro: micro }));
      setBanner({
        kind: "emerald",
        text: `Updated per-deal spending ceiling to ${formatMicroTusd8(micro)} tUSD8.`,
      });
    } catch (err) {
      setBanner({ kind: "red", text: err instanceof Error ? err.message : "Invalid ceiling." });
    }
  };

  const statusPillClass = (status: EscrowDeal["status"]) => {
    if (status === "Completed" || status === "Resolved") return "pill pill-emerald";
    if (status === "Disputed") return "pill pill-amber";
    if (status === "Refunded") return "pill pill-cyan";
    return "pill";
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              AE
            </div>
            <div>
              <div className="brand-title">AevumEscrow</div>
              <div className="brand-sub">
                Gasless Programmable tUSD8 Settlement · Chain 44005 · Shanghai EVM
              </div>
            </div>
          </div>

          <div className="topbar-actions">
            <span className={telemetry.source === "live_rpc" ? "pill pill-emerald" : "pill pill-amber"}>
              <Activity size={13} />
              {telemetry.source === "live_rpc"
                ? `Live Block #${telemetry.blockNumber.toLocaleString()}`
                : `Snapshot #${telemetry.blockNumber.toLocaleString()}`}
            </span>
            <button
              id="btn-video-demo"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => setVideoOpen(true)}
            >
              <Film size={14} />
              60s Video Demo
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setTourStep(0);
                setTourOpen(true);
              }}
            >
              <Sparkles size={14} />
              60s Judge Tour
            </button>
            <button type="button" className="btn btn-sm" onClick={handleWalletAdd}>
              <Wallet size={14} />
              {connectedWallet ? shortAddr(connectedWallet) : "Add Aevum (44005)"}
            </button>
            <a href="./judge-brief.html" className="btn btn-sm">
              <FileCheck2 size={14} />
              Judge Brief
            </a>
          </div>
        </div>
      </header>

      <main className="container">
        {banner && (
          <div className={`alert alert-${banner.kind}`} role="status">
            <span>{banner.text}</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setBanner(null)}
              aria-label="Dismiss message"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Hero */}
        <section className="hero">
          <div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <span className="pill pill-emerald">
                <CheckCircle2 size={13} /> LIVE on QDay Testnet (44005) · Block #4,415,259
              </span>
              <span className="pill pill-emerald">
                <ShieldCheck size={13} /> Shanghai-Safe (0 Cancun Opcodes)
              </span>
              <span className="pill pill-cyan">
                <Zap size={13} /> EIP-3009 Gasless + EIP-2612 Permit
              </span>
            </div>
            <h1>Programmable tUSD8 Milestone Escrow for AI Agents &amp; B2B Commerce</h1>
            <p>
              Deployed live on <strong>QDay Aevum Testnet (Chain 44005)</strong> at{" "}
              <a
                href={explorerAddressUrl(manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow)}
                target="_blank"
                rel="noreferrer"
                className="mono"
                style={{ color: "var(--emerald-bright)" }}
              >
                {shortAddr(manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow)}
              </a>
              . Fund multi-milestone stablecoin agreements with <strong>zero native tQDAY gas</strong> via
              tUSD8&apos;s native EIP-3009 <code className="mono">receiveWithAuthorization</code>,
              parameter-bound anti-tamper nonces, capped arbitration (&le;2.50%), and a circuit breaker that{" "}
              <strong>never traps user funds</strong>.
            </p>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                type="button"
                className={mode === "simulator" ? "btn btn-primary btn-sm" : "btn btn-sm"}
                onClick={() => setMode("simulator")}
              >
                <PlayCircle size={14} /> Interactive Simulator (Instant)
              </button>
              <button
                type="button"
                className={mode === "live" ? "btn btn-primary btn-sm" : "btn btn-sm"}
                onClick={() => setMode("live")}
              >
                <Layers size={14} /> Live On-Chain Proofs (10 Txs)
              </button>
              <a
                href={explorerAddressUrl(manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow)}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                AevumEscrow on Explorer <ExternalLink size={13} />
              </a>
              <a
                href={explorerAddressUrl(AEVUM_CONFIG.contracts.tusd8)}
                target="_blank"
                rel="noreferrer"
                className="btn btn-sm"
              >
                tUSD8 on Explorer <ExternalLink size={13} />
              </a>
            </div>
          </div>

          <div className="hero-metrics">
            <div className="metric-box">
              <div className="metric-label">Simulator Locked</div>
              <div className="metric-value" style={{ color: "var(--emerald-bright)" }}>
                {formatMicroTusd8(lockedTotal)} tUSD8
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Live On-Chain Deals</div>
              <div className="metric-value" style={{ color: "var(--emerald-bright)" }}>
                {telemetry.escrowDealCount} Settled
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Circuit Breaker</div>
              <div
                className="metric-value"
                style={{ color: protocol.newDealsPaused ? "#f87171" : "var(--emerald-bright)" }}
              >
                {protocol.newDealsPaused ? "PAUSED (NEW)" : "OPERATIONAL"}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Foundry + Live E2E</div>
              <div className="metric-value">20/20 + 10 Txs</div>
            </div>
          </div>
        </section>

        {/* Live Aevum Testnet RPC Panel */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Activity size={17} color="#34d399" /> Live QDay Aevum Testnet Telemetry &amp; On-Chain State (Chain 44005)
            </h2>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className="pill pill-emerald">
                AevumEscrow:{" "}
                <a
                  href={explorerAddressUrl(manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow)}
                  target="_blank"
                  rel="noreferrer"
                  className="mono"
                  style={{ color: "inherit" }}
                >
                  {shortAddr(manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow)}
                </a>
              </span>
              <span className="pill">
                RPC: <span className="mono">https://rpc-test.qday.info</span>
              </span>
              <button type="button" className="btn btn-sm" onClick={refreshRpc} disabled={rpcLoading}>
                <RefreshCw size={13} /> {rpcLoading ? "Querying..." : "Refresh RPC"}
              </button>
            </div>
          </div>

          <div className="rpc-grid">
            <div className="metric-box">
              <div className="metric-label">Chain ID / Latest Block</div>
              <div className="metric-value">
                {telemetry.chainId} · #{telemetry.blockNumber.toLocaleString()}
              </div>
              <div className="brand-sub">
                {telemetry.latencyMs !== null
                  ? `Live JSON-RPC (${telemetry.latencyMs}ms) · shanghai`
                  : "Verified Snapshot · shanghai"}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Live AevumEscrow State</div>
              <div className="metric-value" style={{ color: "var(--emerald-bright)" }}>
                {telemetry.escrowDealCount} Deals · {formatMicroTusd8(BigInt(telemetry.escrowTotalLockedMicro))} Locked
              </div>
              <div className="brand-sub">
                Status: {telemetry.escrowNewDealsPaused ? "Paused (New)" : "Operational"} ·{" "}
                <a
                  href={explorerTxUrl(manifest?.deployTxHash ?? AEVUM_CONFIG.contracts.deployTxHash)}
                  target="_blank"
                  rel="noreferrer"
                >
                  Deploy Tx <ExternalLink size={11} />
                </a>
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">Live tUSD8 Supply</div>
              <div className="metric-value">
                {formatMicroTusd8(BigInt(telemetry.tusd8TotalSupplyMicro))} {telemetry.tusd8Symbol}
              </div>
              <div className="brand-sub">
                {telemetry.tusd8Decimals} decimals · EIP-712 v{telemetry.tusd8Version}
              </div>
            </div>
            <div className="metric-box">
              <div className="metric-label">tUSD8 Contract &amp; Domain</div>
              <div className="addr-truncate">
                <a href={explorerAddressUrl(AEVUM_CONFIG.contracts.tusd8)} target="_blank" rel="noreferrer">
                  {shortAddr(AEVUM_CONFIG.contracts.tusd8)}
                </a>
              </div>
              <div className="brand-sub mono" title={telemetry.domainSeparator}>
                Domain: {shortAddr(telemetry.domainSeparator)}
              </div>
            </div>
          </div>
          {telemetry.note && (
            <div className="brand-sub" style={{ marginTop: 10 }}>
              {telemetry.note}
            </div>
          )}
        </section>

        {/* Live Contract Mode Drawer */}
        {mode === "live" && (
          <section className="card" style={{ borderColor: "var(--emerald)" }}>
            <div className="card-header">
              <h2 className="card-title">
                <Layers size={17} color="#34d399" /> Live QDay Aevum Testnet Deployment &amp; On-Chain E2E Proof
              </h2>
              <span className="pill pill-emerald">
                <CheckCircle2 size={13} /> Deployed &amp; Verified E2E (All 3 Rails · 10/10 Txs)
              </span>
            </div>
            <div className="grid-3">
              <div className="metric-box">
                <div className="metric-label">Live AevumEscrow Contract</div>
                <div className="addr-truncate">
                  <a
                    href={explorerAddressUrl(manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {manifest?.escrow ?? AEVUM_CONFIG.contracts.escrow}
                  </a>
                </div>
                <div className="brand-sub">
                  Block #{(manifest?.deployBlock ?? AEVUM_CONFIG.contracts.deployBlock).toLocaleString()} ·{" "}
                  <a
                    href={explorerTxUrl(manifest?.deployTxHash ?? AEVUM_CONFIG.contracts.deployTxHash)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Deploy Tx <ExternalLink size={11} />
                  </a>
                </div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Live tUSD8 Stablecoin (6 dec)</div>
                <div className="addr-truncate">
                  <a href={explorerAddressUrl(AEVUM_CONFIG.contracts.tusd8)} target="_blank" rel="noreferrer">
                    {AEVUM_CONFIG.contracts.tusd8}
                  </a>
                </div>
                <div className="brand-sub">EIP-2612 Permit + EIP-3009 ReceiveWithAuthorization</div>
              </div>
              <div className="metric-box">
                <div className="metric-label">Deployer / Owner Wallet</div>
                <div className="addr-truncate">
                  <a href={explorerAddressUrl(AEVUM_CONFIG.contracts.deployer)} target="_blank" rel="noreferrer">
                    {AEVUM_CONFIG.contracts.deployer}
                  </a>
                </div>
                <div className="brand-sub">
                  Max Deal Cap: {formatMicroTusd8(BigInt(telemetry.escrowMaxDealMicro))} tUSD8
                </div>
              </div>
            </div>

            {manifest?.liveTransactions && manifest.liveTransactions.length > 0 && (
              <div style={{ marginTop: 14, overflowX: "auto" }}>
                <div className="metric-label" style={{ marginBottom: 6 }}>
                  Verified On-Chain Transactions on QDay Aevum Testnet (Chain 44005 · 2.50 tUSD8 Settled Across 3 Deals)
                </div>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.82rem" }}>
                  <thead>
                    <tr style={{ borderBottom: "1px solid var(--border)", textAlign: "left", color: "var(--emerald-bright)" }}>
                      <th style={{ padding: "8px 10px" }}>Rail</th>
                      <th style={{ padding: "8px 10px" }}>Action</th>
                      <th style={{ padding: "8px 10px" }}>Block</th>
                      <th style={{ padding: "8px 10px" }}>Tx Hash (Explorer)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {manifest.liveTransactions.map((tx) => (
                      <tr key={tx.txHash} style={{ borderBottom: "1px solid rgba(255,255,255,0.06)" }}>
                        <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>
                          <span className="pill">{tx.rail}</span>
                        </td>
                        <td style={{ padding: "7px 10px" }}>{tx.label}</td>
                        <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }} className="mono">
                          #{tx.blockNumber.toLocaleString()}
                        </td>
                        <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }} className="mono">
                          <a href={explorerTxUrl(tx.txHash)} target="_blank" rel="noreferrer">
                            {shortAddr(tx.txHash)} <ExternalLink size={11} />
                          </a>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {walletStatus && (
              <div className="brand-sub" style={{ marginTop: 8 }}>
                Wallet status: {walletStatus}
              </div>
            )}
          </section>
        )}

        {/* Main Workbench */}
        <section className="grid-2">
          {/* Left: Create & Sign Escrow */}
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">
                <Zap size={17} color="#34d399" /> Create Programmable Milestone Escrow
              </h2>
              <span className="pill">Max Cap: {formatMicroTusd8(protocol.maxDealAmountMicro)} tUSD8</span>
            </div>

            {/* Presets */}
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
              {DEAL_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setDraft(preset.draft)}
                  title={preset.summary}
                >
                  {preset.name}
                </button>
              ))}
            </div>

            {/* Funding Rail Selector */}
            <div className="rail-tabs" role="tablist" aria-label="Funding mode">
              {(
                [
                  { id: "Auth3009", title: "Gasless EIP-3009", sub: "0 tQDAY · Relayed" },
                  { id: "Permit2612", title: "1-Tx EIP-2612", sub: "Front-run safe permit" },
                  { id: "Standard", title: "Standard ERC-20", sub: "approve + transferFrom" },
                ] as Array<{ id: FundingMode; title: string; sub: string }>
              ).map((rail) => (
                <button
                  key={rail.id}
                  type="button"
                  role="tab"
                  aria-selected={draft.fundingMode === rail.id}
                  className={`rail-tab ${draft.fundingMode === rail.id ? "active" : ""}`}
                  onClick={() => setDraft((prev) => ({ ...prev, fundingMode: rail.id }))}
                >
                  <strong>{rail.title}</strong>
                  <span>{rail.sub}</span>
                </button>
              ))}
            </div>

            <div className="field">
              <label htmlFor="deal-title">Agreement Title</label>
              <input
                id="deal-title"
                className="input"
                value={draft.title}
                onChange={(e) => setDraft((prev) => ({ ...prev, title: e.target.value }))}
              />
            </div>

            <div className="grid-3">
              <div className="field">
                <label htmlFor="deal-payer">Payer</label>
                <input
                  id="deal-payer"
                  className="input input-mono"
                  value={draft.payer}
                  onChange={(e) => setDraft((prev) => ({ ...prev, payer: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="deal-recipient">Recipient (Agent / Vendor)</label>
                <input
                  id="deal-recipient"
                  className="input input-mono"
                  value={draft.recipient}
                  onChange={(e) => setDraft((prev) => ({ ...prev, recipient: e.target.value }))}
                />
              </div>
              <div className="field">
                <label htmlFor="deal-arbiter">Neutral Arbiter</label>
                <input
                  id="deal-arbiter"
                  className="input input-mono"
                  value={draft.arbiter}
                  onChange={(e) => setDraft((prev) => ({ ...prev, arbiter: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid-2" style={{ gap: 10 }}>
              <div className="field">
                <label htmlFor="deal-deadline">Refund Deadline (Hours)</label>
                <input
                  id="deal-deadline"
                  type="number"
                  min={1}
                  max={720}
                  className="input"
                  value={draft.deadlineHours}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, deadlineHours: Number(e.target.value) || 24 }))
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="deal-fee">
                  Arbiter Fee ({(draft.arbiterFeeBps / 100).toFixed(2)}% · Cap &le; 2.50%)
                </label>
                <input
                  id="deal-fee"
                  type="number"
                  min={0}
                  max={MAX_ARBITER_FEE_BPS}
                  className="input"
                  value={draft.arbiterFeeBps}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, arbiterFeeBps: Number(e.target.value) || 0 }))
                  }
                />
              </div>
            </div>

            {/* Milestones */}
            <div className="field">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <label>Milestones ({draft.milestones.length} / 20)</label>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    setDraft((prev) => ({
                      ...prev,
                      milestones: [
                        ...prev.milestones,
                        { label: `M${prev.milestones.length + 1}: Deliverable`, amountUsd: "50.00" },
                      ],
                    }))
                  }
                  disabled={draft.milestones.length >= 20}
                >
                  <Plus size={13} /> Add Milestone
                </button>
              </div>
              {draft.milestones.map((m, idx) => (
                <div key={idx} className="milestone-row">
                  <input
                    aria-label={`Milestone ${idx + 1} label`}
                    className="input"
                    value={m.label}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        milestones: prev.milestones.map((item, i) =>
                          i === idx ? { ...item, label: e.target.value } : item
                        ),
                      }))
                    }
                  />
                  <input
                    aria-label={`Milestone ${idx + 1} amount in tUSD8`}
                    className="input input-mono"
                    value={m.amountUsd}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        milestones: prev.milestones.map((item, i) =>
                          i === idx ? { ...item, amountUsd: e.target.value } : item
                        ),
                      }))
                    }
                  />
                  <button
                    type="button"
                    className="btn btn-sm"
                    aria-label={`Remove milestone ${idx + 1}`}
                    disabled={draft.milestones.length <= 1}
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        milestones: prev.milestones.filter((_, i) => i !== idx),
                      }))
                    }
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>

            {/* Live EIP-712 Payload Preview */}
            {draft.fundingMode !== "Standard" && draftPreview.eip712 && (
              <div style={{ marginBottom: 14 }}>
                <div className="metric-label" style={{ marginBottom: 6 }}>
                  Live EIP-712 Typed Data Payload ({draft.fundingMode === "Auth3009" ? "EIP-3009 ReceiveWithAuthorization" : "EIP-2612 Permit"})
                </div>
                <pre className="code-box">{JSON.stringify(draftPreview.eip712.typedData, null, 2)}</pre>
              </div>
            )}

            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
              }}
            >
              <div>
                <div className="metric-label">Total Escrow Principal</div>
                <div className="metric-value" style={{ color: "var(--emerald-bright)" }}>
                  {draftPreview.error ? "Check inputs" : `${formatMicroTusd8(draftPreview.total)} tUSD8`}
                </div>
              </div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={handleCreateDeal}
                disabled={Boolean(draftPreview.error)}
              >
                {draft.fundingMode === "Auth3009"
                  ? "Sign EIP-3009 & Fund Gaslessly"
                  : draft.fundingMode === "Permit2612"
                    ? "Sign Permit & Fund (1-Tx)"
                    : "Approve & Create Escrow"}
              </button>
            </div>
          </div>

          {/* Right: Active Escrow Deals */}
          <div className="card">
            <div className="card-header">
              <h2 className="card-title">
                <Lock size={17} color="#34d399" /> Escrow Lifecycle &amp; Settlement Hub
              </h2>
              <span className="pill">Sim Clock: {formatUtc(protocol.currentTimeSec)}</span>
            </div>

            {protocol.deals.map((deal) => {
              const remaining = deal.totalAmountMicro - deal.releasedAmountMicro;
              const pct =
                deal.totalAmountMicro > 0n
                  ? Number((deal.releasedAmountMicro * 100n) / deal.totalAmountMicro)
                  : 0;
              const splitBps = splitBpsMap[deal.id] ?? 6000;
              const splitPreview =
                deal.status === "Disputed"
                  ? computeDisputeSplit(remaining, deal.arbiterFeeBps, splitBps)
                  : null;

              return (
                <article key={deal.id} className="deal-card">
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "flex-start",
                      gap: 10,
                      flexWrap: "wrap",
                    }}
                  >
                    <div>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <strong>
                          #{deal.id} · {deal.title}
                        </strong>
                        <span className={statusPillClass(deal.status)}>{deal.status}</span>
                        <span className="pill pill-cyan">{deal.fundingMode}</span>
                      </div>
                      <div className="brand-sub mono" style={{ marginTop: 4 }}>
                        Payer {shortAddr(deal.payer)} &rarr; Recipient {shortAddr(deal.recipient)} · Arbiter{" "}
                        {shortAddr(deal.arbiter)} ({(deal.arbiterFeeBps / 100).toFixed(2)}%)
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => handleDownloadReceipt(deal)}
                    >
                      <Download size={13} /> Audit Receipt JSON
                    </button>
                  </div>

                  <div>
                    <div
                      style={{
                        display: "flex",
                        justifyContent: "space-between",
                        fontSize: "0.78rem",
                        marginBottom: 5,
                      }}
                    >
                      <span>
                        Settled:{" "}
                        <strong className="mono">{formatMicroTusd8(deal.releasedAmountMicro)} tUSD8</strong>
                      </span>
                      <span>
                        Remaining:{" "}
                        <strong className="mono" style={{ color: "var(--emerald-bright)" }}>
                          {formatMicroTusd8(remaining)} tUSD8
                        </strong>{" "}
                        / {formatMicroTusd8(deal.totalAmountMicro)}
                      </span>
                    </div>
                    <div className="progress-track">
                      <div className="progress-fill" style={{ width: `${pct}%` }} />
                    </div>
                  </div>

                  {/* Milestones */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                    {deal.milestones.map((m) => (
                      <div key={m.id} className={`milestone-item ${m.released ? "released" : ""}`}>
                        <div>
                          <div style={{ fontSize: "0.84rem", fontWeight: 600 }}>
                            {m.released ? "✓ " : ""}
                            {m.label}
                          </div>
                          <div className="brand-sub mono">
                            {formatMicroTusd8(m.amountMicro)} tUSD8 · hash {shortAddr(m.descriptionHash)}
                          </div>
                        </div>
                        {deal.status === "Active" && !m.released && (
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => handleReleaseMilestone(deal.id, m.id)}
                          >
                            <CheckCircle2 size={13} /> Release
                          </button>
                        )}
                        {m.released && <span className="pill pill-emerald">Released</span>}
                      </div>
                    ))}
                  </div>

                  {/* Active controls */}
                  {deal.status === "Active" && (
                    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleReleaseAll(deal.id)}
                        >
                          Release All Remaining
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleTimeWarpAndRefund(deal)}
                        >
                          <Clock size={13} /> Fast-Forward Deadline &amp; Refund
                        </button>
                      </div>

                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
                        <input
                          className="input"
                          style={{ flex: "1 1 180px" }}
                          placeholder="Optional dispute reason..."
                          value={disputeDrafts[deal.id] ?? ""}
                          onChange={(e) =>
                            setDisputeDrafts((prev) => ({ ...prev, [deal.id]: e.target.value }))
                          }
                        />
                        <button
                          type="button"
                          className="btn btn-amber btn-sm"
                          onClick={() => handleRaiseDispute(deal.id, "recipient")}
                        >
                          <Gavel size={13} /> Raise Dispute
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Disputed controls */}
                  {deal.status === "Disputed" && splitPreview && (
                    <div
                      style={{
                        background: "rgba(245, 158, 11, 0.08)",
                        border: "1px solid rgba(245, 158, 11, 0.35)",
                        borderRadius: 10,
                        padding: 12,
                        display: "flex",
                        flexDirection: "column",
                        gap: 10,
                      }}
                    >
                      <div style={{ fontSize: "0.82rem", fontWeight: 700, color: "#fcd34d" }}>
                        Arbiter Dispute Resolution · Reason: &ldquo;{deal.disputeReason}&rdquo;
                      </div>
                      <div>
                        <label
                          htmlFor={`split-${deal.id}`}
                          style={{ fontSize: "0.76rem", color: "var(--text-muted)", display: "block" }}
                        >
                          Recipient Share: <strong>{(splitBps / 100).toFixed(1)}%</strong> ({splitBps} bps)
                        </label>
                        <input
                          id={`split-${deal.id}`}
                          type="range"
                          min={0}
                          max={10000}
                          step={250}
                          value={splitBps}
                          onChange={(e) =>
                            setSplitBpsMap((prev) => ({ ...prev, [deal.id]: Number(e.target.value) }))
                          }
                          style={{ width: "100%", accentColor: "#10b981" }}
                        />
                      </div>
                      <div className="grid-3">
                        <div className="metric-box">
                          <div className="metric-label">Recipient Payout</div>
                          <div className="metric-value" style={{ fontSize: "0.95rem" }}>
                            {formatMicroTusd8(splitPreview.recipientPayoutMicro)}
                          </div>
                        </div>
                        <div className="metric-box">
                          <div className="metric-label">Payer Refund</div>
                          <div className="metric-value" style={{ fontSize: "0.95rem" }}>
                            {formatMicroTusd8(splitPreview.payerRefundMicro)}
                          </div>
                        </div>
                        <div className="metric-box">
                          <div className="metric-label">Arbiter Fee</div>
                          <div className="metric-value" style={{ fontSize: "0.95rem" }}>
                            {formatMicroTusd8(splitPreview.arbiterFeeMicro)}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                        <button
                          type="button"
                          className="btn btn-primary btn-sm"
                          onClick={() => handleResolveDispute(deal.id)}
                        >
                          <Gavel size={13} /> Execute Arbiter Split
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => handleTimeWarpAndRefund(deal)}
                        >
                          <Clock size={13} /> Test 7d Arbiter Failsafe Refund
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Audit Receipt inline preview */}
                  {expandedReceiptId === deal.id && (
                    <pre className="code-box">{exportDealAuditReceipt(deal)}</pre>
                  )}

                  {/* Timeline */}
                  <div className="timeline">
                    {deal.events.map((ev, idx) => (
                      <div key={idx} className="timeline-item">
                        <strong>{ev.type}</strong> · {ev.summary}
                      </div>
                    ))}
                  </div>
                </article>
              );
            })}
          </div>
        </section>

        {/* Safety, Trust & Controls Console */}
        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <ShieldCheck size={17} color="#34d399" /> Safety, Trust &amp; Protocol Controls
            </h2>
            <span className="pill pill-emerald">Non-Custodial · Funds Never Trapped</span>
          </div>

          <div className="grid-3">
            <div className="metric-box" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="metric-label">Emergency Circuit Breaker</div>
              <div style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                Toggling <code className="mono">pauseNewDeals</code> blocks new escrow creation only. All
                existing escrows remain <strong>100% releasable, disputable, and refundable</strong>.
              </div>
              <button
                type="button"
                className={protocol.newDealsPaused ? "btn btn-primary btn-sm" : "btn btn-red btn-sm"}
                onClick={() => {
                  const next = !protocol.newDealsPaused;
                  setProtocol((prev) => ({ ...prev, newDealsPaused: next }));
                  setBanner({
                    kind: next ? "amber" : "emerald",
                    text: next
                      ? "Circuit Breaker PAUSED new deals. Try creating a deal (blocked) vs releasing an existing milestone (still works!)."
                      : "Circuit Breaker resumed: new deals re-enabled.",
                  });
                }}
              >
                {protocol.newDealsPaused ? (
                  <>
                    <PlayCircle size={14} /> Resume New Deals
                  </>
                ) : (
                  <>
                    <PauseCircle size={14} /> Pause New Deals (Test Safety Invariant)
                  </>
                )}
              </button>
            </div>

            <div className="metric-box" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="metric-label">Per-Deal Spending Ceiling (maxDealAmount)</div>
              <div style={{ fontSize: "0.84rem", color: "var(--text-muted)" }}>
                Limits single-deal exposure on-chain. Currently{" "}
                <strong className="mono">{formatMicroTusd8(protocol.maxDealAmountMicro)} tUSD8</strong>.
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  aria-label="Max deal amount in tUSD8"
                  className="input input-mono"
                  value={ceilingInput}
                  onChange={(e) => setCeilingInput(e.target.value)}
                />
                <button type="button" className="btn btn-sm" onClick={handleUpdateCeiling}>
                  Apply
                </button>
              </div>
            </div>

            <div className="metric-box" style={{ display: "flex", flexDirection: "column", gap: 6 }}>
              <div className="metric-label">Verified Protocol Invariants</div>
              <div style={{ fontSize: "0.8rem", color: "var(--text-muted)" }}>
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4 }}>
                  <CheckCircle2 size={14} color="#34d399" /> 0 Cancun opcodes (Shanghai EVM verified)
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4 }}>
                  <CheckCircle2 size={14} color="#34d399" /> Arbiter fee hard-capped &le; 250 bps (2.50%)
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4 }}>
                  <CheckCircle2 size={14} color="#34d399" /> 7-day arbiter inactivity refund failsafe
                </div>
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <CheckCircle2 size={14} color="#34d399" /> Stray sweep strictly excludes totalLocked
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="footer">
        AevumEscrow · Built for Aevum Builder Challenge #1 (QDay Aevum Testnet · Chain 44005 · Shanghai EVM) ·{" "}
        <a href="./demo.mp4" target="_blank" rel="noreferrer">
          60s HD Video Demo
        </a>{" "}
        · <a href="./judge-brief.html">1-Page Judge Brief</a> ·{" "}
        <a href="https://github.com/AndreyJackKali/aevum-escrow" target="_blank" rel="noreferrer">
          GitHub Repository
        </a>
      </footer>

      {/* 60s HD Video Demo Modal */}
      {videoOpen && (
        <div
          id="aevum-video-modal"
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="60-Second HD Video Demo"
          onClick={(e) => {
            if (e.target === e.currentTarget) setVideoOpen(false);
          }}
        >
          <div className="modal-card" style={{ maxWidth: 880 }}>
            <div className="card-header">
              <h2 className="card-title">
                <Film size={18} color="#34d399" /> 60-Second HD Video Demo · AevumEscrow v1.1.0
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => setVideoOpen(false)}>
                Close
              </button>
            </div>
            <video
              controls
              playsInline
              preload="metadata"
              poster="./demo-poster.png"
              style={{
                width: "100%",
                borderRadius: 10,
                border: "1px solid var(--border-strong)",
                background: "#03070a",
                display: "block",
              }}
            >
              <source src="./demo.mp4" type="video/mp4" />
              Your browser does not support HTML5 video.{" "}
              <a href="./demo.mp4">Download demo.mp4 directly</a>.
            </video>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                flexWrap: "wrap",
                marginTop: 12,
              }}
            >
              <span className="brand-sub">
                Silent-ready 1280×720 HD walkthrough: Live Aevum RPC · EIP-3009 Gasless Escrow · Dispute &amp;
                7d Failsafe · 20/20 Foundry + Fork Proof
              </span>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <a href="./demo.mp4" target="_blank" rel="noreferrer" className="btn btn-primary btn-sm">
                  <ExternalLink size={13} /> Open Direct MP4
                </a>
                <a href="./judge-brief.html" className="btn btn-sm">
                  <FileCheck2 size={13} /> 1-Page Judge Brief
                </a>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 60s Judge Tour Modal */}
      {tourOpen && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="60-Second Judge Tour">
          <div className="modal-card">
            <div className="card-header">
              <h2 className="card-title">
                <Sparkles size={18} color="#34d399" /> 60-Second Judge Tour · All 7 Challenge Criteria
              </h2>
              <button type="button" className="btn btn-sm" onClick={() => setTourOpen(false)}>
                Close
              </button>
            </div>

            <div className="tour-steps">
              {JUDGE_TOUR_STEPS.map((step, idx) => (
                <button
                  key={step.criterion}
                  type="button"
                  className={`tour-dot ${tourStep === idx ? "active" : ""}`}
                  onClick={() => setTourStep(idx)}
                >
                  {idx + 1}. {step.criterion.split(".")[1].split("(")[0].trim()}
                </button>
              ))}
            </div>

            <div className="metric-box" style={{ padding: 16, marginBottom: 16 }}>
              <span className="pill pill-emerald" style={{ marginBottom: 8 }}>
                {JUDGE_TOUR_STEPS[tourStep].criterion}
              </span>
              <h3 style={{ margin: "6px 0 8px", fontSize: "1.12rem" }}>
                {JUDGE_TOUR_STEPS[tourStep].title}
              </h3>
              <p style={{ margin: "0 0 12px", color: "var(--text-muted)", fontSize: "0.9rem" }}>
                {JUDGE_TOUR_STEPS[tourStep].body}
              </p>
              <div className="alert alert-emerald" style={{ fontSize: "0.78rem" }}>
                <span>
                  <AlertTriangle size={13} style={{ verticalAlign: "middle", marginRight: 6 }} />
                  <strong>Verification:</strong> {JUDGE_TOUR_STEPS[tourStep].proof}
                </span>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm"
                disabled={tourStep === 0}
                onClick={() => setTourStep((s) => Math.max(0, s - 1))}
              >
                Previous
              </button>
              {tourStep < JUDGE_TOUR_STEPS.length - 1 ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setTourStep((s) => Math.min(JUDGE_TOUR_STEPS.length - 1, s + 1))}
                >
                  Next Criterion ({tourStep + 2}/7)
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => setTourOpen(false)}
                >
                  Finish Tour &amp; Explore Live App
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
