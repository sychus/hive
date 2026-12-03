import { appendFile, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** sessionId → ISO time the human marked its finished turn as reviewed. Persisted atomically. */
export class AckStore {
  private acks = new Map<string, string>();
  private loaded = false;

  constructor(private readonly path: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) if (typeof v === "string") this.acks.set(k, v);
      }
    } catch {
      // No file yet: nothing acknowledged.
    }
  }

  async get(sessionId: string): Promise<string | null> {
    await this.load();
    return this.acks.get(sessionId) ?? null;
  }

  async ack(sessionId: string, at: string): Promise<void> {
    await this.load();
    this.acks.set(sessionId, at);
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(this.acks), null, 2));
    await rename(tmp, this.path);
  }
}

export interface AuditEntry {
  action: string;
  sessionId: string;
  result: string;
  detail?: string;
}

/** Append-only log of every action taken from the panel. */
export async function audit(path: string, entry: AuditEntry): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await appendFile(path, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
}
