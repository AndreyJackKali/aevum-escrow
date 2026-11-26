#!/usr/bin/env node
// Verifies that compiled artifacts from contracts/src/ contain ZERO Cancun-only opcodes,
// guaranteeing compatibility with QDay Aevum Testnet (Chain 44005, Shanghai EVM).
// Usage: node scripts/check-shanghai.mjs [contracts/out]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const CANCUN_OPCODES = {
  0x49: "BLOBHASH",
  0x4a: "BLOBBASEFEE",
  0x5c: "TLOAD",
  0x5d: "TSTORE",
  0x5e: "MCOPY",
};

const outDir = process.argv[2] ?? "contracts/out";

function* walkJson(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walkJson(full);
    else if (entry.endsWith(".json")) yield full;
  }
}

function scanBytecode(hex) {
  const bytes = Buffer.from(hex.replace(/^0x/, ""), "hex");
  if (bytes.length === 0) return [];
  const cborLen = bytes.length >= 2 ? bytes.readUInt16BE(bytes.length - 2) + 2 : 0;
  const codeEnd = cborLen < bytes.length ? bytes.length - cborLen : bytes.length;
  const hits = [];
  for (let i = 0; i < codeEnd; i++) {
    const op = bytes[i];
    if (CANCUN_OPCODES[op]) hits.push(`${CANCUN_OPCODES[op]}@0x${i.toString(16)}`);
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f; // skip PUSH immediate bytes
  }
  return hits;
}

let checked = 0;
let failures = 0;

for (const file of walkJson(outDir)) {
  const artifact = JSON.parse(readFileSync(file, "utf8"));
  const source = Object.keys(artifact.metadata?.settings?.compilationTarget ?? {})[0] ?? "";
  if (!source.startsWith("src/")) continue;

  for (const [phase, hex] of [
    ["creation", artifact.bytecode?.object],
    ["runtime", artifact.deployedBytecode?.object],
  ]) {
    if (!hex || hex === "0x") continue;
    checked++;
    const bad = scanBytecode(hex);
    if (bad.length > 0) {
      failures++;
      console.error(`FAIL ${source} (${phase}): forbidden Cancun opcodes -> ${bad.join(", ")}`);
    }
  }
}

if (checked === 0) {
  console.error(`No compiled src/ artifacts found in ${outDir}. Run \`forge build\` first.`);
  process.exit(1);
}
if (failures > 0) {
  console.error("Shanghai EVM verification failed. Ensure evm_version = \"shanghai\" in foundry.toml.");
  process.exit(1);
}
console.log(`PASS: ${checked} bytecode blobs verified Shanghai-safe (0 Cancun opcodes).`);
