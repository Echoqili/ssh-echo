import { test } from "node:test";
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync, randomUUID, sign, verify } from "node:crypto";
import ssh2 from "ssh2";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { mkdtemp, rmdir } from "node:fs/promises";
import { startTestAgent, sshString, uint32 } from "./lib/test-agent.mjs";

async function fixture(t, keyOverride) {
  const pair = generateKeyPairSync("ed25519");
  const publicKey = keyOverride?.getPublicSSH() || Buffer.concat([sshString(Buffer.from("ssh-ed25519")), sshString(pair.publicKey.export({ type: "spki", format: "der" }).subarray(-32))]);
  const socketDirectory = process.platform === "win32" ? undefined : await mkdtemp(path.join(tmpdir(), "sea-"));
  const address = process.platform === "win32" ? `\\\\.\\pipe\\ssh-echo-agent-${randomUUID()}` : path.join(socketDirectory, "a");
  const agent = await startTestAgent({ address, publicKey, sign: data => keyOverride ? keyOverride.sign(data) : sign(null, data, pair.privateKey) });
  t.after(async () => { try { await agent.close(); } finally { if (socketDirectory) await rmdir(socketDirectory); } });
  return { agent, address, publicKey, pair };
}
async function request(address, body, fragmented = false) {
  const socket = connect(address);
  socket.setTimeout(2000, () => socket.destroy(new Error("test agent timeout")));
  const response = new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    socket.on("error", reject);
    socket.on("data", chunk => {
      bytes = Buffer.concat([bytes, chunk]);
      if (bytes.length >= 4 && bytes.length >= bytes.readUInt32BE(0) + 4) resolve(bytes.subarray(4));
    });
  });
  const packet = Buffer.concat([uint32(body.length), body]);
  socket.on("connect", () => {
    if (fragmented) { socket.write(packet.subarray(0, 2)); socket.write(packet.subarray(2, 5)); socket.write(packet.subarray(5)); }
    else socket.write(packet);
  });
  try { return await response; } finally { socket.destroy(); }
}
test("agent lists exactly the temporary Ed25519 identity across fragmented input", async t => {
  const { address, publicKey, agent } = await fixture(t);
  const response = await request(address, Buffer.from([11]), true);
  assert.equal(response[0], 12);
  assert.equal(response.readUInt32BE(1), 1);
  assert.deepEqual(response.subarray(9, 9 + response.readUInt32BE(5)), publicKey);
  assert.equal(agent.stats.identities, 1);
});
test("agent signs actual bytes and returns a verifiable SSH signature", async t => {
  const { address, publicKey, pair, agent } = await fixture(t);
  const message = Buffer.from("real Ed25519 signature test");
  const response = await request(address, Buffer.concat([Buffer.from([13]), sshString(publicKey), sshString(message), uint32(0)]));
  assert.equal(response[0], 14);
  const signature = response.subarray(5);
  const algorithmLength = signature.readUInt32BE(0);
  assert.equal(signature.subarray(4, 4 + algorithmLength).toString(), "ssh-ed25519");
  const raw = signature.subarray(8 + algorithmLength);
  assert.equal(verify(null, message, pair.publicKey, raw), true);
  assert.equal(agent.stats.signatures, 1);
});
test("agent rejects another key, unsupported flags and unknown messages", async t => {
  const { address, publicKey, agent } = await fixture(t);
  for (const body of [Buffer.from([99]), Buffer.concat([Buffer.from([13]), sshString(Buffer.from("other")), sshString(Buffer.from("data")), uint32(0)]), Buffer.concat([Buffer.from([13]), sshString(publicKey), sshString(Buffer.from("data")), uint32(2)])]) {
    assert.deepEqual(await request(address, body), Buffer.from([5]));
  }
  assert.equal(agent.stats.signatures, 0);
});
test("agent accepts the ssh2 OpenSSH-key signing adapter used by the live runner", async t => {
  const key = ssh2.utils.parseKey(ssh2.utils.generateKeyPairSync("ed25519").private);
  assert.equal(key instanceof Error, false);
  const { address, publicKey } = await fixture(t, key);
  const message = Buffer.from("live runner signing adapter");
  const response = await request(address, Buffer.concat([Buffer.from([13]), sshString(publicKey), sshString(message), uint32(0)]));
  assert.equal(response[0], 14);
  const publicObject = createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), publicKey.subarray(-32)]), format: "der", type: "spki" });
  assert.equal(verify(null, message, publicObject, response.subarray(-64)), true);
});
