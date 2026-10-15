import { describe, expect, it, vi } from "vitest";
import { executeTransfer, TransferExecutions, validateResume, type TransferIO } from "@/lib/sftpTransfer";

function memoryIO(source: number[], destination: number[] = []) {
  const bytes = [...destination];
  const io: TransferIO = {
    sourceSize: async () => source.length,
    destinationSize: async () => bytes.length,
    read: async (offset, length) => Uint8Array.from(source.slice(offset, offset + length)),
    readDestination: async (offset, length) => Uint8Array.from(bytes.slice(offset, offset + length)),
    write: vi.fn(async (offset, chunk, truncate) => {
      if (truncate) bytes.length = 0;
      bytes.splice(offset, chunk.length, ...chunk);
    }),
  };
  return { io, bytes };
}

describe("committed SFTP transfer", () => {
  it.each(["upload", "download"])("creates/truncates an empty %s destination", async () => {
    const { io, bytes } = memoryIO([], [9]);
    expect(await executeTransfer({ io, total: 0, signal: new AbortController().signal })).toEqual({ offset: 0, completed: true });
    expect(bytes).toEqual([]);
    expect(io.write).toHaveBeenCalledWith(0, new Uint8Array(), true);
  });
  it("publishes progress only after a destination write resolves", async () => {
    const { io } = memoryIO([1, 2]);
    let release!: () => void;
    const written = new Promise<void>((resolve) => { release = resolve; });
    io.write = async () => written;
    const progress = vi.fn();
    const run = executeTransfer({ io, total: 2, signal: new AbortController().signal, onProgress: progress });
    await vi.waitFor(() => expect(release).toBeTypeOf("function"));
    expect(progress).not.toHaveBeenCalled();
    release();
    await run;
    expect(progress).toHaveBeenCalledWith(2);
  });
  it("rejects early EOF without fabricated completion", async () => {
    const { io } = memoryIO([1]);
    io.sourceSize = async () => 3;
    await expect(executeTransfer({ io, total: 3, chunkSize: 2, signal: new AbortController().signal })).rejects.toThrow(/EOF/);
  });
  it("stops after an in-flight write, retaining its confirmed offset for resume", async () => {
    const { io, bytes } = memoryIO([1, 2, 3, 4]);
    const controller = new AbortController();
    const result = await executeTransfer({ io, total: 4, chunkSize: 2, signal: controller.signal, onProgress: () => controller.abort() });
    expect(result).toEqual({ offset: 2, completed: false });
    expect(bytes).toEqual([1, 2]);
    expect(await executeTransfer({ io, total: 4, startOffset: result.offset, signal: new AbortController().signal })).toEqual({ offset: 4, completed: true });
    expect(bytes).toEqual([1, 2, 3, 4]);
  });
  it("does not write a chunk read after cancellation", async () => {
    const { io } = memoryIO([1]);
    const controller = new AbortController();
    io.read = async () => { controller.abort(); return Uint8Array.of(1); };
    expect(await executeTransfer({ io, total: 1, signal: controller.signal })).toEqual({ offset: 0, completed: false });
    expect(io.write).not.toHaveBeenCalled();
  });
  it.each([[8, 2], [1]])("refuses unrelated or resized partial files %j", async (...destination) => {
    const { io } = memoryIO([1, 2, 3], destination);
    await expect(validateResume(io, 3, 2, new AbortController().signal)).rejects.toThrow();
    expect(io.write).not.toHaveBeenCalled();
  });
  it("checks every prefix chunk and source size before resuming", async () => {
    const { io } = memoryIO([1, 2, 3], [1, 9]);
    await expect(validateResume(io, 3, 2, new AbortController().signal, 1)).rejects.toThrow(/match/);
    io.sourceSize = async () => 4;
    await expect(validateResume(io, 3, 2, new AbortController().signal)).rejects.toThrow(/source/);
  });
  it("does not claim completion or progress after a failed destination write", async () => {
    const { io } = memoryIO([1, 2]);
    io.write = async () => { throw new Error("permission denied"); };
    const onProgress = vi.fn();
    await expect(executeTransfer({ io, total: 2, onProgress, signal: new AbortController().signal })).rejects.toThrow("permission denied");
    expect(onProgress).not.toHaveBeenCalled();
  });
  it("does not truncate a destination when already cancelled", async () => {
    const { io, bytes } = memoryIO([], [7]);
    const controller = new AbortController();
    controller.abort();
    expect(await executeTransfer({ io, total: 0, signal: controller.signal })).toEqual({ offset: 0, completed: false });
    expect(bytes).toEqual([7]);
  });
  it("rejects source changes before overwriting the destination", async () => {
    const { io, bytes } = memoryIO([1], [7]);
    await expect(executeTransfer({ io, total: 2, signal: new AbortController().signal })).rejects.toThrow(/source size changed/);
    expect(bytes).toEqual([7]);
  });
  it("keeps exclusive ownership until an aborted execution settles, including cleanup", async () => {
    const registry = new TransferExecutions();
    const first = registry.begin("a")!;
    registry.abort("a");
    expect(registry.begin("a")).toBeUndefined();
    expect(first.signal.aborted).toBe(true);
    registry.finish("a", first);
    const second = registry.begin("a")!;
    registry.finish("a", first);
    expect(registry.begin("a")).toBeUndefined();
    registry.abortAll();
    expect(second.signal.aborted).toBe(true);
  });
});
