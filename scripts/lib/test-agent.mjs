// Isolated test fixture: only an in-memory Ed25519 identity, no key import or forwarding.
// Wire format: IETF SSH Agent draft, sections 3.5 and 3.6.
import { createServer } from "node:net";
export function uint32(value) { const bytes = Buffer.alloc(4); bytes.writeUInt32BE(value); return bytes; }
export function sshString(value) { return Buffer.concat([uint32(value.length), value]); }
export async function startTestAgent({ address, publicKey, sign }) {
  const sockets = new Set();
  const stats = { identities: 0, signatures: 0 };
  const answer = body => {
    if (body.length === 1 && body[0] === 11) {
      stats.identities++;
      return Buffer.concat([Buffer.from([12]), uint32(1), sshString(publicKey), sshString(Buffer.from("ssh-echo temporary test identity"))]);
    }
    if (body[0] !== 13) return Buffer.from([5]);
    let cursor = 1;
    const string = () => {
      if (cursor + 4 > body.length) throw new Error("missing string length");
      const length = body.readUInt32BE(cursor); cursor += 4;
      if (length > body.length - cursor) throw new Error("truncated string");
      const value = body.subarray(cursor, cursor + length); cursor += length;
      return value;
    };
    const key = string(), data = string();
    if (!key.equals(publicKey) || cursor + 4 !== body.length || body.readUInt32BE(cursor) !== 0) return Buffer.from([5]);
    const signature = sign(data);
    if (!Buffer.isBuffer(signature) || signature.length !== 64) throw new Error("invalid Ed25519 signature");
    stats.signatures++;
    return Buffer.concat([Buffer.from([14]), sshString(Buffer.concat([sshString(Buffer.from("ssh-ed25519")), sshString(signature)]))]);
  };
  const server = createServer(socket => {
    sockets.add(socket);
    socket.setTimeout(10000, () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    let pending = Buffer.alloc(0);
    socket.on("data", chunk => {
      if (pending.length + chunk.length > 1024 * 1024 + 4) { socket.destroy(); return; }
      pending = Buffer.concat([pending, chunk]);
      while (pending.length >= 4) {
        const length = pending.readUInt32BE(0);
        if (length < 1 || length > 1024 * 1024) { socket.destroy(); return; }
        if (pending.length < length + 4) return;
        let response;
        try { response = answer(pending.subarray(4, length + 4)); } catch { response = Buffer.from([5]); }
        pending = pending.subarray(length + 4);
        socket.write(Buffer.concat([uint32(response.length), response]));
      }
    });
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(address, resolve); });
  return { stats, async close() {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  } };
}
