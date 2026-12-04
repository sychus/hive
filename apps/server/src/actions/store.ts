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

/**
 * Sessions the human deleted from Hive. Keyed by session id AND pid, so the same
 * conversation resumed later (new process) shows up again. Persisted atomically.
 */
export class HiddenStore {
  private hidden = new Map<string, number>();
  private loaded = false;

  constructor(private readonly path: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (raw && typeof raw === "object") {
        for (const [k, v] of Object.entries(raw)) if (typeof v === "number") this.hidden.set(k, v);
      }
    } catch {
      // nothing hidden yet
    }
  }

  async isHidden(sessionId: string, pid: number): Promise<boolean> {
    await this.load();
    return this.hidden.get(sessionId) === pid;
  }

  async hide(sessionId: string, pid: number): Promise<void> {
    await this.load();
    this.hidden.set(sessionId, pid);
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(this.hidden), null, 2));
    await rename(tmp, this.path);
  }
}

/** Sessions with desktop notifications turned on (the per-session checkbox). Persisted atomically. */
export class WatchStore {
  private watched = new Set<string>();
  private loaded = false;

  constructor(private readonly path: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (Array.isArray(raw)) for (const id of raw) if (typeof id === "string") this.watched.add(id);
    } catch {
      // nothing watched yet
    }
  }

  async has(sessionId: string): Promise<boolean> {
    await this.load();
    return this.watched.has(sessionId);
  }

  async set(sessionId: string, on: boolean): Promise<void> {
    await this.load();
    if (on) this.watched.add(sessionId);
    else this.watched.delete(sessionId);
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify([...this.watched], null, 2));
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

/** Tickets pinned by hand per session (sessionId → key). Persisted atomically. */
export class TicketStore {
  private pinned = new Map<string, string>();
  private loaded = false;

  constructor(private readonly path: string) {}

  private async load(): Promise<void> {
    if (this.loaded) return;
    this.loaded = true;
    try {
      const raw: unknown = JSON.parse(await readFile(this.path, "utf8"));
      if (raw && typeof raw === "object" && !Array.isArray(raw)) {
        for (const [id, key] of Object.entries(raw)) if (typeof key === "string") this.pinned.set(id, key);
      }
    } catch {
      // nothing pinned yet
    }
  }

  async get(sessionId: string): Promise<string | null> {
    await this.load();
    return this.pinned.get(sessionId) ?? null;
  }

  /** null unpins: the session goes back to the detected ticket. */
  async set(sessionId: string, key: string | null): Promise<void> {
    await this.load();
    if (key) this.pinned.set(sessionId, key);
    else this.pinned.delete(sessionId);
    await mkdir(dirname(this.path), { recursive: true });
    const tmp = `${this.path}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify(Object.fromEntries(this.pinned), null, 2));
    await rename(tmp, this.path);
  }
}
