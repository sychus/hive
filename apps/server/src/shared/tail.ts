import { open, stat } from "node:fs/promises";

export interface TailResult {
  lines: string[];
  /** True when the file shrank or was replaced: the caller must reset its derived state. */
  reset: boolean;
}

/**
 * Incremental line reader. Keeps a byte offset and buffers a partial trailing
 * line, so multi-MB transcripts are read once and then only their new bytes.
 */
export class FileTail {
  private offset = 0;
  private partial = "";
  private ino: number | null = null;

  constructor(readonly path: string) {}

  async read(): Promise<TailResult> {
    let info;
    try {
      info = await stat(this.path);
    } catch {
      return { lines: [], reset: false };
    }

    let reset = false;
    if (info.size < this.offset || (this.ino !== null && info.ino !== this.ino)) {
      this.offset = 0;
      this.partial = "";
      reset = true;
    }
    this.ino = info.ino;
    if (info.size === this.offset) return { lines: [], reset };

    const handle = await open(this.path, "r");
    try {
      const length = info.size - this.offset;
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, this.offset);
      this.offset = info.size;
      const chunk = this.partial + buffer.toString("utf8");
      const parts = chunk.split("\n");
      this.partial = parts.pop() ?? "";
      return { lines: parts, reset };
    } finally {
      await handle.close();
    }
  }
}
