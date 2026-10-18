// Tauri patches this unique marker when embedding the binary in an NSIS bundle.
// All other bytes must match; this does not verify an Authenticode signature.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const prefix = Buffer.from("__TAURI_BUNDLE_TYPE_VAR_");
const originalMarker = Buffer.concat([prefix, Buffer.from("UNK")]);
const sha256 = bytes => createHash("sha256").update(bytes).digest("hex").toUpperCase();
export function compareNsisPayload(candidate, installed) {
  if (!candidate.length || installed.length !== candidate.length) throw new Error("Installed binary is empty or has a different length.");
  const exactMatch = installed.equals(candidate);
  if (!exactMatch) {
    const at = candidate.indexOf(originalMarker);
    if (at < 0 || candidate.indexOf(originalMarker, at + 1) !== -1 || !installed.subarray(at, at + prefix.length).equals(prefix)) {
      throw new Error("Missing, moved or ambiguous Tauri bundle marker.");
    }
    const tag = at + prefix.length;
    if (candidate.subarray(tag, tag + 3).toString() !== "UNK" || installed.subarray(tag, tag + 3).toString() !== "NSS") {
      throw new Error("Unexpected Tauri bundle type change.");
    }
    const normalized = Buffer.from(installed);
    Buffer.from("UNK").copy(normalized, tag);
    if (!normalized.equals(candidate)) throw new Error("Installed executable differs outside the NSIS marker.");
  }
  return { exactMatch, nsisMarkerDifference: !exactMatch, candidateSha256: sha256(candidate), installedSha256: sha256(installed) };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    if (process.argv.length !== 4) throw new Error("Usage: node scripts/check-installed-binary.mjs <candidate.exe> <installed.exe>");
    console.log(JSON.stringify(compareNsisPayload(readFileSync(process.argv[2]), readFileSync(process.argv[3])), null, 2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
