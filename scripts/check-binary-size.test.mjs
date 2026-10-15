import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const directory = mkdtempSync(path.join(tmpdir(), "ssh-echo-size-"));
const binary = path.join(directory, "candidate.exe");
writeFileSync(binary, Buffer.alloc(12));
const run = (...args) => spawnSync(process.execPath, ["scripts/check-binary-size.mjs", ...args], { encoding: "utf8" });
test.after(() => rmSync(directory, { recursive: true, force: true }));
test("accepts a real binary within an explicit byte budget", () => {
  const result = run("--binary", binary, "--max-bytes", "12");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /12 bytes/);
});
test("rejects an oversized binary", () => {
  const result = run("--binary", binary, "--max-bytes", "11");
  assert.equal(result.status, 1);
  assert.match(result.stderr, /exceeds/);
});
test("rejects a missing binary", () => {
  const result = run("--binary", path.join(directory, "missing"));
  assert.equal(result.status, 1);
  assert.match(result.stderr, /missing/i);
});
test("rejects invalid budgets and unknown flags", () => {
  assert.equal(run("--binary", binary, "--max-bytes", "NaN").status, 1);
  assert.equal(run("--ignored").status, 1);
});
