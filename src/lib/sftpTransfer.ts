/** I/O is injected so transfer semantics are identical for uploads and downloads. */
export interface TransferIO {
  sourceSize(): Promise<number>;
  destinationSize(): Promise<number>;
  read(offset: number, length: number): Promise<Uint8Array>;
  readDestination(offset: number, length: number): Promise<Uint8Array>;
  write(offset: number, bytes: Uint8Array, truncate: boolean): Promise<void>;
}

const CHUNK_SIZE = 256 * 1024;

/** Validate the complete existing prefix, using bounded memory, before any append. */
export async function validateResume(io: TransferIO, total: number, offset: number, signal: AbortSignal, chunkSize = CHUNK_SIZE): Promise<void> {
  if (await io.sourceSize() !== total) throw new Error("Transfer source size changed; restart the transfer.");
  if (await io.destinationSize() !== offset) throw new Error("Partial destination size changed; restart the transfer.");
  for (let position = 0; position < offset; position += chunkSize) {
    signal.throwIfAborted();
    const length = Math.min(chunkSize, offset - position);
    const [source, destination] = await Promise.all([io.read(position, length), io.readDestination(position, length)]);
    if (source.length !== length || destination.length !== length || source.some((byte, index) => byte !== destination[index])) {
      throw new Error("Partial destination does not match the source; restart the transfer.");
    }
  }
}

export async function executeTransfer({ io, total, startOffset = 0, chunkSize = CHUNK_SIZE, signal, onProgress }: {
  io: TransferIO;
  total: number;
  startOffset?: number;
  chunkSize?: number;
  signal: AbortSignal;
  onProgress?: (offset: number) => void;
}): Promise<{ offset: number; completed: boolean }> {
  let offset = startOffset;
  if (!Number.isSafeInteger(total) || total < 0 || !Number.isSafeInteger(offset) || offset < 0 || offset > total || !Number.isSafeInteger(chunkSize) || chunkSize < 1) {
    throw new Error("Invalid transfer size or offset.");
  }
  if (signal.aborted) return { offset, completed: false };
  try {
    if (offset > 0) await validateResume(io, total, offset, signal, chunkSize);
    else if (await io.sourceSize() !== total) throw new Error("Transfer source size changed; restart the transfer.");
    if (signal.aborted) return { offset, completed: false };
    if (total === 0) await io.write(0, new Uint8Array(), true);
    while (offset < total && !signal.aborted) {
      const length = Math.min(chunkSize, total - offset);
      const bytes = await io.read(offset, length);
      if (signal.aborted) break;
      if (bytes.length === 0) throw new Error(`Unexpected EOF at ${offset} of ${total} bytes.`);
      if (bytes.length > length) throw new Error("Source returned more bytes than requested.");
      await io.write(offset, bytes, offset === 0);
      offset += bytes.length;
      onProgress?.(offset);
    }
    if (!signal.aborted && await io.sourceSize() !== total) throw new Error("Transfer source size changed during transfer.");
    return { offset, completed: !signal.aborted && offset === total };
  } catch (error) {
    if (signal.aborted) return { offset, completed: false };
    throw error;
  }
}

/** Abort requests never release ownership: the in-flight I/O must settle first. */
export class TransferExecutions {
  private readonly active = new Map<string, AbortController>();
  begin(id: string): AbortController | undefined {
    if (this.active.has(id)) return undefined;
    const controller = new AbortController();
    this.active.set(id, controller);
    return controller;
  }
  abort(id: string): boolean {
    const controller = this.active.get(id);
    controller?.abort();
    return !!controller;
  }
  finish(id: string, controller: AbortController): void {
    if (this.active.get(id) === controller) this.active.delete(id);
  }
  abortAll(): void {
    this.active.forEach((controller) => controller.abort());
  }
}
