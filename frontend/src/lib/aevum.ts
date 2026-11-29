export const AEVUM_CONFIG = {
  networkName: "QDay Aevum Testnet",
  chainId: 44005,
  chainIdHex: "0xabe5",
  rpcUrl: "https://rpc-test.qday.info",
  explorerUrl: "https://explorer-test.qday.info",
  evmVersion: "shanghai",
  maxLogBlockRange: 1000,
  nativeCurrency: {
    name: "Test QDAY",
    symbol: "tQDAY",
    decimals: 18,
  },
  contracts: {
    tusd8: "0x456569838f1d43009A91ebA4263147Afd7233483",
    escrow: "0xb32e113F70247d44b5e986dD56A1008Cc175f406",
    deployTxHash: "0x2d91b4ffeb049a6b3def208848e6363b52241e04f3aeeb2993e209139562a6ea",
    deployBlock: 4415259,
    multicall3: "0xcA11bde05977b3631167028862bE2a173976CA11",
    deployer: "0x5C7852265dAC8d322d761ca5308D18986CCAb32C",
  },
  tusd8Domain: {
    name: "tUSD8",
    version: "2",
    chainId: 44005,
    verifyingContract: "0x456569838f1d43009A91ebA4263147Afd7233483",
    domainSeparator: "0x7838e6c46f8f9874236c9747d9896552a03d22c7c3e701b198879de2cb658022",
  },
} as const;

export interface LiveAevumTelemetry {
  source: "live_rpc" | "verified_snapshot";
  chainId: number;
  blockNumber: number;
  tusd8Name: string;
  tusd8Symbol: string;
  tusd8Decimals: number;
  tusd8TotalSupplyMicro: string;
  tusd8Version: string;
  domainSeparator: string;
  escrowDealCount: number;
  escrowTotalLockedMicro: string;
  escrowNewDealsPaused: boolean;
  escrowMaxDealMicro: string;
  fetchedAtIso: string;
  latencyMs: number | null;
  note?: string;
}

export const FALLBACK_TELEMETRY: LiveAevumTelemetry = {
  source: "verified_snapshot",
  chainId: 44005,
  blockNumber: 4415416,
  tusd8Name: "tUSD8",
  tusd8Symbol: "tUSD8",
  tusd8Decimals: 6,
  tusd8TotalSupplyMicro: "3227400000000",
  tusd8Version: "2",
  domainSeparator: AEVUM_CONFIG.tusd8Domain.domainSeparator,
  escrowDealCount: 3,
  escrowTotalLockedMicro: "0",
  escrowNewDealsPaused: false,
  escrowMaxDealMicro: "1000000000000",
  fetchedAtIso: "2026-11-29T08:30:35Z",
  latencyMs: null,
  note: "Verified on-chain snapshot from Aevum Testnet (Chain 44005) after live E2E settlement.",
};

// Precomputed 4-byte selectors for read-only tUSD8 & AevumEscrow inspection
const SELECTORS = {
  name: "0x06fdde03",
  symbol: "0x95d89b41",
  decimals: "0x313ce567",
  totalSupply: "0x18160ddd",
  domainSeparator: "0x3644e515",
  version: "0x54fd4d50",
  dealCount: "0xeadb3c9c",
  totalLocked: "0x56891412",
  newDealsPaused: "0xeea640a4",
  maxDealAmount: "0x1a672307",
} as const;

async function rpcCall<T>(method: string, params: unknown[], signal: AbortSignal): Promise<T> {
  const res = await fetch(AEVUM_CONFIG.rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    signal,
  });
  if (!res.ok) throw new Error(`RPC HTTP ${res.status}`);
  const data = (await res.json()) as { result?: T; error?: { message?: string } };
  if (data.error || data.result === undefined) {
    throw new Error(data.error?.message ?? "Empty RPC result");
  }
  return data.result;
}

export function decodeAbiString(hex: string): string {
  const clean = hex.replace(/^0x/, "");
  if (clean.length < 128) return "";
  const lengthHex = clean.slice(64, 128);
  const byteLen = Number.parseInt(lengthHex, 16);
  const strHex = clean.slice(128, 128 + byteLen * 2);
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i++) {
    bytes[i] = Number.parseInt(strHex.slice(i * 2, i * 2 + 2), 16);
  }
  return new TextDecoder().decode(bytes);
}

export function decodeAbiUint(hex: string): bigint {
  const clean = hex.replace(/^0x/, "");
  if (!clean) return 0n;
  return BigInt(`0x${clean}`);
}

export async function fetchLiveAevumTelemetry(timeoutMs = 5500): Promise<LiveAevumTelemetry> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const started = Date.now();
  try {
    const t = AEVUM_CONFIG.contracts.tusd8;
    const e = AEVUM_CONFIG.contracts.escrow;
    const [
      chainHex,
      blockHex,
      nameHex,
      symbolHex,
      decHex,
      supplyHex,
      domainHex,
      verHex,
      dealCountHex,
      lockedHex,
      pausedHex,
      maxDealHex,
    ] = await Promise.all([
      rpcCall<string>("eth_chainId", [], controller.signal),
      rpcCall<string>("eth_blockNumber", [], controller.signal),
      rpcCall<string>("eth_call", [{ to: t, data: SELECTORS.name }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: t, data: SELECTORS.symbol }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: t, data: SELECTORS.decimals }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: t, data: SELECTORS.totalSupply }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: t, data: SELECTORS.domainSeparator }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: t, data: SELECTORS.version }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: e, data: SELECTORS.dealCount }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: e, data: SELECTORS.totalLocked }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: e, data: SELECTORS.newDealsPaused }, "latest"], controller.signal),
      rpcCall<string>("eth_call", [{ to: e, data: SELECTORS.maxDealAmount }, "latest"], controller.signal),
    ]);

    return {
      source: "live_rpc",
      chainId: Number(decodeAbiUint(chainHex)),
      blockNumber: Number(decodeAbiUint(blockHex)),
      tusd8Name: decodeAbiString(nameHex) || "tUSD8",
      tusd8Symbol: decodeAbiString(symbolHex) || "tUSD8",
      tusd8Decimals: Number(decodeAbiUint(decHex)),
      tusd8TotalSupplyMicro: decodeAbiUint(supplyHex).toString(),
      tusd8Version: decodeAbiString(verHex) || "2",
      domainSeparator: domainHex,
      escrowDealCount: Number(decodeAbiUint(dealCountHex)),
      escrowTotalLockedMicro: decodeAbiUint(lockedHex).toString(),
      escrowNewDealsPaused: decodeAbiUint(pausedHex) !== 0n,
      escrowMaxDealMicro: decodeAbiUint(maxDealHex).toString(),
      fetchedAtIso: new Date().toISOString(),
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    return {
      ...FALLBACK_TELEMETRY,
      note:
        err instanceof Error
          ? `RPC fallback active (${err.message}). Showing verified Chain 44005 snapshot.`
          : FALLBACK_TELEMETRY.note,
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface EthereumProvider {
  request: (args: { method: string; params?: unknown[] }) => Promise<unknown>;
}

export async function addAevumNetworkToWallet(): Promise<{ ok: boolean; message: string; address?: string }> {
  const eth = (globalThis as unknown as { ethereum?: EthereumProvider }).ethereum;
  if (!eth) {
    return {
      ok: false,
      message:
        "No injected EVM wallet detected in this browser. Install MetaMask or Rabby, or use Simulator Mode right below.",
    };
  }
  try {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: AEVUM_CONFIG.chainIdHex,
          chainName: AEVUM_CONFIG.networkName,
          nativeCurrency: AEVUM_CONFIG.nativeCurrency,
          rpcUrls: [AEVUM_CONFIG.rpcUrl],
          blockExplorerUrls: [AEVUM_CONFIG.explorerUrl],
        },
      ],
    });
    const accounts = (await eth.request({ method: "eth_requestAccounts" })) as string[];
    return {
      ok: true,
      message: "QDay Aevum Testnet (Chain 44005) added & wallet connected.",
      address: accounts[0],
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Wallet network request rejected.",
    };
  }
}

export function explorerAddressUrl(addr: string): string {
  return `${AEVUM_CONFIG.explorerUrl}/address/${addr}`;
}

export function explorerTxUrl(txHash: string): string {
  return `${AEVUM_CONFIG.explorerUrl}/tx/${txHash}`;
}
