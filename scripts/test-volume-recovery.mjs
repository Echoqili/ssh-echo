#!/usr/bin/env node
// Real Rust/Tauri commands -> isolated OpenSSH -> bounded, disposable tmpfs.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { generateKeyPairSync, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const token = randomUUID();
const label = `ssh-echo.acceptance=${token}`;
const containerName = `ssh-echo-volume-${token}`;
const directory = mkdtempSync(path.join(os.tmpdir(), "ssh-echo-isolated-volume-"));
const evidence = path.join(project, ".dbg", `volume-recovery-${token}`);
mkdirSync(evidence, { recursive: true });
const knownPath = path.join(directory, "known_hosts");
const password = randomBytes(24).toString("hex");
let container;
let cleanupComplete = false;
const summary = { token, passed: false, cleanupComplete: false };
const redact = text => String(text).replaceAll(password, "[redacted]");
const docker = (args, input) => execFileSync("docker", args, { input, encoding: "utf8", windowsHide: true, timeout: 60000, stdio: ["pipe", "pipe", "pipe"] }).trim();
function nativeBinary() {
  if (process.env.SSH_TEST_BINARY) return path.resolve(process.env.SSH_TEST_BINARY);
  const debug = path.join(project, "src-tauri", "target", ...(process.env.CARGO_BUILD_TARGET ? [process.env.CARGO_BUILD_TARGET] : []), "debug");
  // harness = false 的 ssh_live 目标在较新 Cargo 中输出到 debug/build/<crate>/<hash>/out，
  // 旧版本/其他配置则在 debug/deps；两处都扫描以兼容。
  const dirs = [path.join(debug, "deps")];
  const buildRoot = path.join(debug, "build", "ssh-echo");
  if (existsSync(buildRoot)) {
    for (const entry of readdirSync(buildRoot, { withFileTypes: true })) {
      if (entry.isDirectory()) dirs.push(path.join(buildRoot, entry.name, "out"));
    }
  }
  const files = dirs.flatMap(dir => existsSync(dir)
    ? readdirSync(dir).filter(name => /^ssh_live-[\da-f]+(?:\.exe)?$/.test(name)).map(name => path.join(dir, name))
    : []).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!files.length) throw new Error("Build the debug ssh_live executable first.");
  return files[0];
}
async function runNative(binary, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, [], { cwd: project, env: { ...process.env, ...env }, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], timeout: 180000, killSignal: "SIGKILL" });
    let stdout = "", stderr = "";
    child.stdout.on("data", bytes => { stdout += bytes; });
    child.stderr.on("data", bytes => { stderr += bytes; });
    child.once("error", reject);
    child.once("close", (code, signal) => resolve({ code, signal, stdout: redact(stdout), stderr: redact(stderr) }));
  });
}
try {
  const binary = nativeBinary();
  if (docker(["info", "--format", "{{.OSType}}"]) !== "linux") throw new Error("Fixture requires a Linux Docker daemon.");
  try {
    container = docker(["run", "--detach", "--name", containerName, "--label", label,
      "--publish", "127.0.0.1::22", "--shm-size", "8m", "--memory", "128m", "--pids-limit", "64",
      "--env", `SSH_ECHO_FIXTURE_TOKEN=${token}`, "ssh-echo-ssh-fixture:local"]);
  } catch (error) {
    // A failed start can still leave a created container. The final ownership
    // check applies before removing it by this run's unique name as well.
    const probe = spawnSync("docker", ["inspect", containerName], { windowsHide: true, timeout: 15000, stdio: "ignore" });
    if (probe.status === 0) container = containerName;
    throw error;
  }
  const deadline = Date.now() + 20000;
  let publicKey;
  while (Date.now() < deadline) {
    try { publicKey = docker(["exec", container, "cat", "/etc/ssh/ssh_host_ed25519_key.pub"]); break; }
    catch { await delay(200); }
  }
  if (!publicKey) throw new Error("Container SSH host key was not generated.");
  docker(["exec", "--interactive", container, "chpasswd"], `acceptance:${password}\n`);
  const binding = docker(["port", container, "22/tcp"]);
  const port = binding.match(/^127\.0\.0\.1:(\d+)$/)?.[1];
  if (!port) throw new Error("Fixture must be published only on IPv4 loopback.");
  const env = { SSH_TEST_HOST: "127.0.0.1", SSH_TEST_PORT: port, SSH_TEST_USER: "acceptance",
    SSH_TEST_PASSWORD: password, SSH_TEST_AUTH_METHOD: "password", SSH_TEST_PROXY_JUMP: "none",
    SSH_TEST_AUTH_ONLY: "0", SSH_TEST_ENOSPC_ONLY: "1", SSH_TEST_VOLUME_TOKEN: token,
    SSH_TEST_REMOTE_DIR: "/dev/shm", SSH_TEST_SOAK_SECS: "0", SSH_TEST_IDLE_SECS: "12",
    SSH_ECHO_TEST_KNOWN_HOSTS: knownPath };
  const key = generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const wrongWire = Buffer.concat([Buffer.from([0, 0, 0, 11]), Buffer.from("ssh-ed25519"), Buffer.from([0, 0, 0, 32]), key]);
  writeFileSync(knownPath, `127.0.0.1:${port} ssh-ed25519 ${wrongWire.toString("base64")}\n`);
  const rejected = await runNative(binary, env);
  writeFileSync(path.join(evidence, "wrong-key.log"), rejected.stdout + rejected.stderr);
  const rejectedLog = rejected.stdout + rejected.stderr;
  if (rejected.code === 0 || !/key|密钥/i.test(rejectedLog)) {
    throw new Error(`Wrong pinned host key was not explicitly rejected by Rust (exit=${rejected.code}, signal=${rejected.signal}).\n${rejectedLog.slice(-4000)}`);
  }
  console.log("PASS: Rust rejects the fixture with an incorrect pinned host key");
  writeFileSync(knownPath, `127.0.0.1:${port} ${publicKey.split(/\s+/).slice(0, 2).join(" ")}\n`);
  const accepted = await runNative(binary, env);
  writeFileSync(path.join(evidence, "stdout.log"), accepted.stdout);
  writeFileSync(path.join(evidence, "stderr.log"), accepted.stderr);
  console.log(accepted.stdout);
  if (accepted.stderr) console.error(accepted.stderr);
  if (accepted.code !== 0) throw new Error(`Native volume acceptance failed (exit=${accepted.code}, signal=${accepted.signal})`);
  for (const marker of ["PASS: real ENOSPC whole-file", "PASS: real ENOSPC range upload", "PASS: freeing only the test partial file", "PASS: volume recovery sandbox removed", "PASS: volume recovery sessions disconnected"]) {
    if (!accepted.stdout.includes(marker)) throw new Error(`Missing acceptance result: ${marker}`);
  }
  summary.passed = true;
  summary.image = docker(["inspect", "--format", "{{.Image}}", container]);
  summary.nativeBinary = path.relative(project, binary);
} finally {
  try {
    if (container) {
      const logs = spawnSync("docker", ["logs", container], { encoding: "utf8", windowsHide: true, timeout: 15000 });
      writeFileSync(path.join(evidence, "container.log"), redact((logs.stdout || "") + (logs.stderr || "")));
      try { summary.stateBeforeCleanup = JSON.parse(docker(["inspect", "--format", "{{json .State}}", container])); }
      catch (error) { summary.metadataError = redact(error.message); }
      const ownedToken = docker(["inspect", "--format", '{{index .Config.Labels "ssh-echo.acceptance"}}', container]);
      if (ownedToken !== token) throw new Error("Refusing to remove a container without this run's ownership label.");
      docker(["rm", "--force", "--volumes", container]);
    }
    cleanupComplete = true;
  } finally {
    summary.cleanupComplete = cleanupComplete;
    writeFileSync(path.join(evidence, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
    rmSync(directory, { recursive: true, force: true });
    console.log(`Evidence: ${evidence}`);
  }
}
console.log("PASS: isolated full-volume recovery and owned-container cleanup");
