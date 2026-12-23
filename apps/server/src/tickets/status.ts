import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { TICKET_STATUS_CATEGORY, type TicketStatus, type TicketStatusCategory } from "@hive/contracts";
import { isObject, str } from "../shared/json.ts";
import type { JiraConfig } from "./jira.ts";

/**
 * Where a ticket stands in Jira, for the status chip next to its key.
 *
 * Hive's rule here: asking Jira must never slow down or break the snapshot. get() answers from
 * memory at once; a stale or unknown key is looked up in the background, all keys of a refresh in
 * ONE request. A failed lookup keeps the last status and pauses for a while, so a wrong token
 * costs one request a minute, not one per refresh. Only ticket keys leave this machine, and only
 * to the site you configured.
 */

/** Jira's own three status categories ("new", "indeterminate", "done"), mapped to ours. */
const CATEGORY: Record<string, TicketStatusCategory> = {
  new: TICKET_STATUS_CATEGORY.TODO,
  indeterminate: TICKET_STATUS_CATEGORY.IN_PROGRESS,
  done: TICKET_STATUS_CATEGORY.DONE,
};

/** Same shape as a ticket key; anything else is never put in a query. */
const KEY_EXACT = /^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/;

const MAX_KEYS_PER_REQUEST = 50;
const MAX_TOKEN_LENGTH = 4096;
const MAX_STATUS_NAME = 60;

/** Reads the first line of the token file; null if it's missing, empty or absurdly long. */
export async function readTokenFile(path: string): Promise<string | null> {
  const resolved = path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path;
  try {
    const first = (await readFile(resolved, "utf8")).split("\n", 1)[0]?.trim() ?? "";
    return first && first.length <= MAX_TOKEN_LENGTH ? first : null;
  } catch {
    return null;
  }
}

/** The statuses in a Jira search response, by issue key. Anything unexpected is skipped. */
export function parseStatuses(body: unknown): Map<string, TicketStatus> {
  const out = new Map<string, TicketStatus>();
  const issues = isObject(body) && Array.isArray(body.issues) ? body.issues : [];
  for (const issue of issues) {
    if (!isObject(issue)) continue;
    const key = str(issue.key);
    const fields = isObject(issue.fields) ? issue.fields : null;
    const status = fields && isObject(fields.status) ? fields.status : null;
    const name = status ? str(status.name)?.trim() : null;
    if (!key || !status || !name) continue;
    const categoryKey = isObject(status.statusCategory) ? str(status.statusCategory.key) : null;
    out.set(key, { name: name.slice(0, MAX_STATUS_NAME), category: (categoryKey && CATEGORY[categoryKey]) || null });
  }
  return out;
}

export interface StatusCacheOptions {
  fetchImpl?: typeof fetch;
  readToken?: (path: string) => Promise<string | null>;
  now?: () => number;
  /** How long a status is fresh before it's looked up again. */
  ttlMs?: number;
  /** After a failed lookup, how long before the next try. */
  failureBackoffMs?: number;
  /** Keys asked for within this window go out in one request. */
  batchMs?: number;
  timeoutMs?: number;
  /** Called when the reason for failing changes (once per change), never with a secret in it. */
  onProblem?: (problem: string | null) => void;
}

interface Entry {
  status: TicketStatus | null;
  fetchedAt: number;
}

export class TicketStatusCache {
  private readonly fetchImpl: typeof fetch;
  private readonly readToken: (path: string) => Promise<string | null>;
  private readonly now: () => number;
  private readonly ttlMs: number;
  private readonly failureBackoffMs: number;
  private readonly batchMs: number;
  private readonly timeoutMs: number;
  private readonly onProblem: (problem: string | null) => void;

  private entries = new Map<string, Entry>();
  private wanted = new Set<string>();
  private jira: JiraConfig | null = null;
  private account: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private inFlight = false;
  private blockedUntil = 0;
  private problem: string | null = null;

  constructor(options: StatusCacheOptions = {}) {
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.readToken = options.readToken ?? readTokenFile;
    this.now = options.now ?? Date.now;
    this.ttlMs = options.ttlMs ?? 60_000;
    this.failureBackoffMs = options.failureBackoffMs ?? 60_000;
    this.batchMs = options.batchMs ?? 50;
    this.timeoutMs = options.timeoutMs ?? 8_000;
    this.onProblem = options.onProblem ?? ((p) => p && console.warn(`[hive] ticket status unavailable: ${p}`));
  }

  /** What's known right now, never waiting on the network. Asks for a refresh when stale. */
  get(key: string, jira: JiraConfig | undefined): TicketStatus | null {
    if (!jira || !KEY_EXACT.test(key)) return null;
    this.useAccount(jira);
    const entry = this.entries.get(key);
    if (!entry || this.now() - entry.fetchedAt >= this.ttlMs) this.want(key);
    return entry?.status ?? null;
  }

  /** Another site or account means every cached status belongs to someone else's view. */
  private useAccount(jira: JiraConfig): void {
    const account = `${jira.site}|${jira.email}`;
    if (this.account !== null && this.account !== account) {
      this.entries.clear();
      this.wanted.clear();
      this.blockedUntil = 0;
      this.setProblem(null);
    }
    this.account = account;
    this.jira = jira;
  }

  private want(key: string): void {
    if (this.now() < this.blockedUntil) return;
    this.wanted.add(key);
    if (!this.timer && !this.inFlight) this.timer = setTimeout(() => void this.flush(), this.batchMs);
  }

  private async flush(): Promise<void> {
    this.timer = null;
    const jira = this.jira;
    if (!jira || this.wanted.size === 0 || this.inFlight) return;
    const keys = [...this.wanted].slice(0, MAX_KEYS_PER_REQUEST);
    for (const key of keys) this.wanted.delete(key);
    this.inFlight = true;
    try {
      const token = await this.readToken(jira.tokenFile);
      if (!token) return this.fail("no token in the token file");
      const jql = `key in (${keys.join(",")})`;
      const url = `${jira.site}/rest/api/3/search/jql?jql=${encodeURIComponent(jql)}&fields=status&maxResults=${keys.length}`;
      const res = await this.fetchImpl(url, {
        headers: { Accept: "application/json", Authorization: `Basic ${Buffer.from(`${jira.email}:${token}`).toString("base64")}` },
        // A redirect would carry the credentials to wherever it points.
        redirect: "error",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return this.fail(`Jira answered ${res.status}`);
      const found = parseStatuses(await res.json());
      const at = this.now();
      // A key Jira didn't return (no such issue, or no permission) is remembered as unknown too,
      // so it's asked again after the TTL, not on every refresh.
      for (const key of keys) this.entries.set(key, { status: found.get(key) ?? null, fetchedAt: at });
      this.setProblem(null);
    } catch {
      this.fail("couldn't reach Jira");
    } finally {
      this.inFlight = false;
      if (this.wanted.size > 0 && !this.timer) this.timer = setTimeout(() => void this.flush(), this.batchMs);
    }
  }

  private fail(problem: string): void {
    this.blockedUntil = this.now() + this.failureBackoffMs;
    this.wanted.clear();
    this.setProblem(problem);
  }

  private setProblem(problem: string | null): void {
    if (problem === this.problem) return;
    this.problem = problem;
    this.onProblem(problem);
  }
}
