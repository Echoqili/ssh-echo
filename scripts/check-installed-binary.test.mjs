import { test } from "node:test";
import assert from "node:assert/strict";
import { compareNsisPayload } from "./check-installed-binary.mjs";
const binary = tag => Buffer.from(`test-prefix__TAURI_BUNDLE_TYPE_VAR_${tag}test-payload`);
test("accepts byte-identical nonempty payloads", () => {
  assert.equal(compareNsisPayload(binary("NSS"), binary("NSS")).exactMatch, true);
});
test("accepts only the documented UNK to NSS bundle marker change", () => {
  const result = compareNsisPayload(binary("UNK"), binary("NSS"));
  assert.equal(result.exactMatch, false);
  assert.equal(result.nsisMarkerDifference, true);
  assert.notEqual(result.candidateSha256, result.installedSha256);
});
test("allows unchanged bundle-type lookup strings elsewhere in the executable", () => {
  const lookup = binary("NSS");
  assert.equal(compareNsisPayload(Buffer.concat([lookup, binary("UNK")]), Buffer.concat([lookup, binary("NSS")])).nsisMarkerDifference, true);
});
test("rejects other byte changes, unexpected tags, truncation and missing markers", () => {
  const changed = binary("NSS"); changed[0] ^= 1;
  for (const installed of [changed, binary("MSI"), binary("NSS").subarray(1), Buffer.alloc(binary("UNK").length)]) {
    assert.throws(() => compareNsisPayload(binary("UNK"), installed));
  }
  assert.throws(() => compareNsisPayload(Buffer.alloc(0), Buffer.alloc(0)));
});
test("rejects ambiguous duplicate bundle markers", () => {
  assert.throws(() => compareNsisPayload(Buffer.concat([binary("UNK"), binary("UNK")]), Buffer.concat([binary("NSS"), binary("NSS")])));
});
