import { stat, readFile } from "node:fs/promises";
import { isObject, str, type JsonObject } from "../shared/json.ts";
import { parseJiraConfig, type JiraConfig } from "./jira.ts";

/**
 * Which ticket a session is working on, so a person running many sessions doesn't lose track.
 * Nothing about any tracker is hardcoded: the prefixes that count and the link come from the
 * user's own config file (see TicketConfig). Without prefixes, any KEY-123 counts except the
 * well-known non-tickets below.
 */

/** A ticket key as trackers write them: PROJECT-123 (Jira, Linear, YouTrack...). */
const KEY = /\b([A-Z][A-Z0-9]{1,9})-(\d{1,7})\b/g;

/** Shapes that look like keys but never are, when no prefix allowlist is configured. */
const NOT_TICKETS = new Set(["UTF", "ISO", "SHA", "MD", "RFC", "CVE", "CWE", "AES", "RSA", "HTTP", "TLS", "SSL", "IPV", "ES", "GPT", "TAB", "X", "UTC", "GMT", "COVID"]);

export interface TicketMention {
  key: string;
  at: string | null;
}

export interface TicketConfig {
  /** Uppercase prefixes that count ("ATS", "CAT5"). null = any key except NOT_TICKETS. */
  prefixes: string[] | null;
  /** Link template with {key}, e.g. "https://acme.atlassian.net/browse/{key}". null = no link. */
  url: string | null;
  /** Access to Jira Cloud for the ticket's status. Absent = no network call is ever made. */
  jira?: JiraConfig;
}

export const NO_CONFIG: TicketConfig = { prefixes: null, url: null };

const PREFIX = /^[A-Z][A-Z0-9]{0,9}$/;
const KEY_EXACT = /^[A-Z][A-Z0-9]{0,9}-\d{1,7}$/;

/** True for a value a person may pin by hand: one key, nothing else. */
export function isTicketKey(value: unknown): value is string {
  return typeof value === "string" && KEY_EXACT.test(value);
}

/**
 * With prefixes configured, only those count. Without, any prefix with two letters in a row
 * (so "Z0-9" or "X1-2" don't) that isn't a well-known non-ticket.
 */
function counts(prefix: string, config: TicketConfig): boolean {
  if (config.prefixes) return config.prefixes.includes(prefix);
  return /[A-Z]{2}/.test(prefix) && !NOT_TICKETS.has(prefix);
}

/** Every key in a text, in order, that the config says counts. */
export function extractTickets(text: string, config: TicketConfig): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(KEY)) {
    const prefix = m[1]!;
    if (counts(prefix, config)) out.push(`${prefix}-${m[2]}`);
  }
  return out;
}

/** Harness-injected blocks inside a user line that the person didn't write. */
const INJECTED = /<(task-notification|system-reminder|local-command-stdout|local-command-stderr|bash-stdout|bash-stderr)>[\s\S]*?<\/\1>/g;

/**
 * What the PERSON typed on a transcript line: their prompt, or a slash command with its args
 * (`<command-args>start epic CAT5-123</command-args>` counts). Tool results, meta lines,
 * subagent lines and harness-injected notices don't: tickets merely looked up or mentioned by
 * a tool would otherwise win.
 */
export function promptText(o: JsonObject): string | null {
  // A compaction summary (isCompactSummary) recaps old work: its tickets are history, not now.
  if (o.type !== "user" || o.isMeta === true || o.isSidechain === true || o.isCompactSummary === true) return null;
  const message = isObject(o.message) ? o.message : null;
  const content = message?.content;
  const texts: string[] = [];
  if (typeof content === "string") texts.push(content);
  if (Array.isArray(content)) {
    for (const block of content) if (isObject(block) && block.type === "text" && typeof block.text === "string") texts.push(block.text);
  }
  const text = texts.join("\n").replace(INJECTED, "").trim();
  return text || null;
}

/** The ticket mentioned LAST: the one the person moved on to, not the one named most often. */
export function latestTicket(mentions: TicketMention[], config: TicketConfig): string | null {
  for (let i = mentions.length - 1; i >= 0; i--) {
    const [key] = extractTickets(mentions[i]!.key, config);
    if (key) return key;
  }
  return null;
}

/** A branch named after its ticket ("feat/ATS-847-capacity", "CAT5-775"). */
export function branchTicket(branch: string | null, config: TicketConfig): string | null {
  if (!branch) return null;
  return extractTickets(branch.toUpperCase(), config)[0] ?? null;
}

/** The link for a key, from the user's template; only http(s) links are ever produced. */
export function ticketUrl(key: string, config: TicketConfig): string | null {
  if (!config.url || !/^https?:\/\//.test(config.url) || !config.url.includes("{key}")) return null;
  return config.url.replaceAll("{key}", encodeURIComponent(key));
}

/** Parses config.json's `tickets` section; anything malformed falls back to no config. */
export function parseTicketConfig(raw: unknown): TicketConfig {
  const t = isObject(raw) && isObject(raw.tickets) ? raw.tickets : null;
  if (!t) return NO_CONFIG;
  const prefixes = Array.isArray(t.prefixes)
    ? t.prefixes.filter((p): p is string => typeof p === "string").map((p) => p.trim().toUpperCase()).filter((p) => PREFIX.test(p))
    : null;
  const jira = parseJiraConfig(t.jira);
  return { prefixes: prefixes && prefixes.length > 0 ? prefixes : null, url: str(t.url), ...(jira ? { jira } : {}) };
}

/**
 * Reads the config file, again whenever it changes on disk: adding a prefix takes effect on
 * the next refresh, with no restart.
 */
export class TicketConfigFile {
  private mtimeMs = -1;
  private current: TicketConfig = NO_CONFIG;

  constructor(private readonly path: string) {}

  async get(): Promise<TicketConfig> {
    let mtimeMs: number;
    try {
      mtimeMs = (await stat(this.path)).mtimeMs;
    } catch {
      this.mtimeMs = -1;
      return (this.current = NO_CONFIG);
    }
    if (mtimeMs !== this.mtimeMs) {
      this.mtimeMs = mtimeMs;
      try {
        this.current = parseTicketConfig(JSON.parse(await readFile(this.path, "utf8")));
      } catch {
        this.current = NO_CONFIG;
      }
    }
    return this.current;
  }
}
