import { randomBytes } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ATTACHMENT_LIMITS, REASON, type ReasonCode } from "@hive/contracts";

export interface DecodedAttachment {
  name: string;
  bytes: Buffer;
}

export type AttachmentsResult = { ok: true; files: DecodedAttachment[] } | { ok: false; code: ReasonCode };

const MAX_NAME_CHARS = 80;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** Uploaded files older than this are removed the next time something is attached. */
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The name ends up inside a path typed into a terminal: keep only characters that need no quoting
 * and can't climb out of the folder (no slashes, no leading dot). Keeps the extension readable.
 */
export function safeFileName(raw: unknown): string {
  const base = typeof raw === "string" ? (raw.split(/[\\/]/).pop() ?? "") : "";
  const cleaned = base.normalize("NFKD").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._]+/, "");
  const name = cleaned.slice(-MAX_NAME_CHARS);
  return name || "file";
}

/** Validates and decodes the upload entirely in memory: nothing touches the disk yet. */
export function decodeAttachments(raw: unknown): AttachmentsResult {
  if (raw === undefined || raw === null) return { ok: true, files: [] };
  if (!Array.isArray(raw)) return { ok: false, code: REASON.BAD_ATTACHMENT };
  if (raw.length > ATTACHMENT_LIMITS.MAX_FILES) return { ok: false, code: REASON.TOO_MANY_ATTACHMENTS };

  const files: DecodedAttachment[] = [];
  let total = 0;
  for (const item of raw) {
    if (typeof item !== "object" || item === null) return { ok: false, code: REASON.BAD_ATTACHMENT };
    const { name, data } = item as { name?: unknown; data?: unknown };
    if (typeof data !== "string" || !BASE64.test(data)) return { ok: false, code: REASON.BAD_ATTACHMENT };
    // Size from the base64 length first, so an oversized body is never decoded.
    const approx = Math.floor((data.length * 3) / 4);
    if (approx > ATTACHMENT_LIMITS.MAX_FILE_BYTES + 3) return { ok: false, code: REASON.ATTACHMENT_TOO_BIG };
    const bytes = Buffer.from(data, "base64");
    if (bytes.length === 0) return { ok: false, code: REASON.BAD_ATTACHMENT };
    total += bytes.length;
    if (bytes.length > ATTACHMENT_LIMITS.MAX_FILE_BYTES || total > ATTACHMENT_LIMITS.MAX_TOTAL_BYTES) {
      return { ok: false, code: REASON.ATTACHMENT_TOO_BIG };
    }
    files.push({ name: safeFileName(name), bytes });
  }
  return { ok: true, files };
}

/** Removes uploads older than KEEP_MS. Best effort: never blocks a send. */
export async function pruneUploads(root: string, now = Date.now()): Promise<void> {
  try {
    for (const dir of await readdir(root)) {
      const path = join(root, dir);
      const info = await stat(path).catch(() => null);
      if (info && now - info.mtimeMs > KEEP_MS) await rm(path, { recursive: true, force: true });
    }
  } catch {
    // no uploads folder yet
  }
}

/**
 * Writes each file to `<root>/<sessionId>/<batch>/<name>` (owner-only) and returns the absolute
 * paths. One folder per batch keeps equal names from colliding. `remove` undoes the batch.
 */
export async function saveAttachments(
  root: string,
  sessionId: string,
  files: DecodedAttachment[],
): Promise<{ paths: string[]; remove: () => Promise<void> }> {
  const batchDir = join(root, sessionId, `${Date.now()}-${randomBytes(3).toString("hex")}`);
  await mkdir(batchDir, { recursive: true, mode: 0o700 });
  const paths: string[] = [];
  const used = new Set<string>();
  for (const [i, f] of files.entries()) {
    // Two pasted screenshots are both "image.png": the later ones get a numeric prefix.
    const name = used.has(f.name) ? `${i + 1}-${f.name}` : f.name;
    used.add(name);
    const path = join(batchDir, name);
    await writeFile(path, f.bytes, { mode: 0o600 });
    paths.push(path);
  }
  return { paths, remove: () => rm(batchDir, { recursive: true, force: true }) };
}

/** The line typed into the terminal: Claude Code opens files by path. */
export function withAttachmentPaths(text: string, paths: string[]): string {
  if (paths.length === 0) return text;
  const lead = text || "Please look at the attached file(s).";
  return `${lead} Attached: ${paths.join(" ")}`;
}
