#!/usr/bin/env node
// Opt-in real-key authentication checks. Only UUID-tagged temporary keys are authorized.
import ssh2 from "ssh2";
import { startTestAgent } from "./lib/test-agent.mjs";
import { spawn, spawnSync } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID, randomBytes, timingSafeEqual } from "node:crypto";
const { Client, utils } = ssh2;

const fixture = await readFile(new URL("./test-ssh.mjs", import.meta.url), "utf8");
const defaultValue = (name) => fixture.match(new RegExp(`const ${name} = [^;]+ \\|\\| "([^"]+)";`))?.[1];
const host = process.env.SSH_TEST_HOST || defaultValue("HOST");
const username = process.env.SSH_TEST_USER || defaultValue("USER");
const password = process.env.SSH_TEST_PASSWORD || defaultValue("PASSWORD");
if (!host || !username || !password) throw new Error("Set SSH_TEST_HOST, SSH_TEST_USER and SSH_TEST_PASSWORD");
const port = Number(process.env.SSH_TEST_PORT || 22);
const knownPath = process.env.SSH_TEST_KNOWN_HOSTS || path.join(process.env.APPDATA || "", "ssh-echo", "known_hosts");
const known = await readFile(knownPath, "utf8");
const entry = known.split(/\r?\n/).find((line) => line.startsWith(`${host}:${port} `) || port === 22 && line.startsWith(`${host} `));
if (!entry) throw new Error("Test host must already be trusted by the app");
let expected;
const legacy = entry.match(/Ed25519PublicKey\(\[([\d, ]+)\]/);
if (legacy) {
  const data = Buffer.from(legacy[1].split(",").map(Number));
  if (data.length !== 32) throw new Error("Invalid stored legacy public key");
  expected = Buffer.concat([Buffer.from([0,0,0,11]), Buffer.from("ssh-ed25519"), Buffer.from([0,0,0,32]), data]);
} else expected = Buffer.from(entry.split(/\s+/)[2], "base64");
const token = `ssh-echo-auth-${randomUUID()}`;
const directory = await mkdtemp(path.join(tmpdir(), "ssh-echo-auth-"));
const conn = new Client();
let authorizedPath, sftp, agent, appended = false;
const call = (object, method, ...args) => new Promise((resolve, reject) => {
  const deadline = setTimeout(() => reject(new Error(`SFTP ${method} deadline exceeded`)), 15000);
  object[method](...args, (error, result) => {
    clearTimeout(deadline);
    error ? reject(error) : resolve(result);
  });
});
const remote = (command) => new Promise((resolve, reject) => conn.exec(command, (error, stream) => {
  if (error) return reject(error);
  const deadline = setTimeout(() => { stream.close(); reject(new Error("Authorization cleanup deadline exceeded")); }, 15000);
  let stderr = "";
  stream.on("data", () => {});
  stream.stderr.on("data", (data) => { stderr += data; });
  stream.on("close", (code) => { clearTimeout(deadline); code === 0 ? resolve() : reject(new Error(`Remote cleanup failed (${code}): ${stderr.slice(0, 300)}`)); });
}));
const quote = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const run = (command, args, env = {}) => new Promise((resolve, reject) => {
  const child = spawn(command, args, { windowsHide: true, stdio: "inherit", env: {...process.env, ...env} });
  child.once("error", reject);
  child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code}`)));
});
try {
  const keys = [];
  for (const encrypted of [false, true]) {
    const file = path.join(directory, encrypted ? "encrypted" : "plain");
    const passphrase = encrypted ? randomBytes(20).toString("hex") : "";
    const generated = spawnSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", passphrase, "-C", token, "-f", file], { windowsHide: true, encoding: "utf8" });
    if (generated.status !== 0) throw new Error("Could not generate temporary Ed25519 test key");
    keys.push({file, passphrase, publicKey: (await readFile(`${file}.pub`, "utf8")).trim()});
  }
  await new Promise((resolve, reject) => {
    conn.once("ready", resolve); conn.on("error", reject);
    conn.connect({host, port, username, password, readyTimeout:10000, hostVerifier:(key) => key.length === expected.length && timingSafeEqual(key, expected)});
  });
  sftp = await call(conn, "sftp");
  const home = await call(sftp, "realpath", ".");
  // Do not create or change the permissions of an existing user's .ssh directory.
  await call(sftp, "stat", `${home}/.ssh`);
  authorizedPath = `${home}/.ssh/authorized_keys`;
  const newLines = `\n${keys.map((key) => key.publicKey).join("\n")}\n`;
  // appendFile cannot truncate previously authorized keys.
  appended = true;
  await call(sftp, "appendFile", authorizedPath, newLines, {mode:0o600});
  for (const key of keys) {
    console.log(`INFO: real ${key.passphrase ? "encrypted" : "unencrypted"} Ed25519 authentication`);
    const executable = process.env.SSH_TEST_BINARY;
    await run(executable || "cargo", executable ? [] : ["test", "--manifest-path", "src-tauri/Cargo.toml", "--test", "ssh_live", "--offline"], {
      SSH_TEST_HOST:host, SSH_TEST_PORT:String(port), SSH_TEST_USER:username,
      SSH_TEST_PASSWORD:password, SSH_TEST_AUTH_METHOD:"publickey", SSH_TEST_AUTH_ONLY:"1",
      SSH_TEST_IDENTITY_FILE:key.file, SSH_TEST_IDENTITY_PASSPHRASE:key.passphrase,
    });
  }
  console.log("PASS: actual Rust public-key and encrypted-private-key auth plus reconnect");
  if (process.env.SSH_TEST_AGENT === "1") {
    const key = utils.parseKey(await readFile(keys[0].file));
    if (key instanceof Error || key.type !== "ssh-ed25519") throw new Error("Could not parse temporary agent identity");
    const address = process.platform === "win32" ? `\\\\.\\pipe\\ssh-echo-agent-${randomUUID()}` : path.join(directory, "agent.sock");
    agent = await startTestAgent({ address, publicKey: key.getPublicSSH(), sign: data => key.sign(data) });
    const executable = process.env.SSH_TEST_BINARY;
    const args = executable ? [] : ["test", "--manifest-path", "src-tauri/Cargo.toml", "--test", "ssh_live", "--offline", "--locked"];
    const env = {
      SSH_TEST_HOST: host, SSH_TEST_PORT: String(port), SSH_TEST_USER: username,
      SSH_TEST_PASSWORD: password, SSH_TEST_AUTH_METHOD: "agent", SSH_TEST_AUTH_ONLY: "1",
      SSH_TEST_IDENTITY_FILE: "", SSH_TEST_IDENTITY_PASSPHRASE: "", SSH_AUTH_SOCK: address,
      SSH_TEST_PROXY_JUMP: "none",
    };
    await run(executable || "cargo", args, env);
    if (agent.stats.signatures < 2) throw new Error("Agent must sign both connection and reconnect");
    console.log("PASS: Rust Agent authentication and reconnect through isolated temporary agent");
    const signatures = agent.stats.signatures;
    const jumpHost = host.includes(":") ? `[${host}]` : host;
    await run(executable || "cargo", args, { ...env, SSH_TEST_PROXY_JUMP: `${username}@${jumpHost}:${port}` });
    if (agent.stats.signatures - signatures < 4) throw new Error("Both jump and target must authenticate through the agent on reconnect");
    console.log("PASS: real remote ProxyJump and reconnect via test server back to the same host; independent hop machines not covered");
  }
} finally {
  try {
    let agentCloseError;
    try { await agent?.close(); } catch (error) { agentCloseError = error; }
    if (appended) {
      // Revoke only this run's line ranges in place. Never rewrite/truncate the
      // user's whole file; preserve every other byte and append offset.
      const cleanup = `import fcntl, os, sys
p, token = sys.argv[1], sys.argv[2].encode()
with open(p, 'r+b', buffering=0) as f:
    fcntl.flock(f, fcntl.LOCK_EX)
    original = f.read()
    offset = 0
    for line in original.splitlines(keepends=True):
        if token in line:
            if os.pread(f.fileno(), len(line), offset) != line:
                raise RuntimeError('authorization changed concurrently; manual cleanup required')
            end = bytes([10]) if line.endswith(bytes([10])) else b''
            blank = b'#' + b' ' * (len(line) - len(end) - 1) + end
            if os.pwrite(f.fileno(), blank, offset) != len(line):
                raise RuntimeError('short authorization cleanup write')
        offset += len(line)
    os.fsync(f.fileno())
    f.seek(0)
    if token in f.read(): raise RuntimeError('authorization marker remains')
`;
      try {
        await remote(`python3 -c ${quote(cleanup)} ${quote(authorizedPath)} ${quote(token)}`);
        console.log("PASS: revoked only this run's temporary keys; unrelated authorization bytes preserved");
      } catch (error) {
        console.error(`Cleanup action required for ${authorizedPath}, marker ${token}`);
        throw error;
      }
    }
    if (agentCloseError) throw agentCloseError;
  } finally {
    sftp?.end();
    conn.destroy();
    await rm(directory, {recursive:true, force:true});
  }
}
