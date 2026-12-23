import { isObject, str } from "../shared/json.ts";

/**
 * Optional access to Jira Cloud, only to show where a ticket stands. Without it Hive makes no
 * network call at all. The token never lives in config.json (people paste that file in bug
 * reports): it sits in a file of its own, whose path is what config.json holds.
 */
export interface JiraConfig {
  /** The site's origin, https only: "https://acme.atlassian.net". */
  site: string;
  /** The Atlassian account the API token belongs to. */
  email: string;
  /** A file whose first line is that API token. "~/" means your home. */
  tokenFile: string;
}

/** https only, and no credentials smuggled into the URL: this is where the token will be sent. */
function normalizeSite(value: string | null): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username || url.password) return null;
  return url.origin;
}

/** Basic auth joins email and token with ":", so an email holding one (or any space) can't be right. */
function validEmail(value: string | null): string | null {
  const email = value?.trim() ?? "";
  return /^[^\s:@]+@[^\s:@]+$/.test(email) ? email : null;
}

/** Parses config.json's `tickets.jira`; anything incomplete means "not configured". */
export function parseJiraConfig(raw: unknown): JiraConfig | null {
  if (!isObject(raw)) return null;
  const site = normalizeSite(str(raw.site));
  const email = validEmail(str(raw.email));
  const tokenFile = str(raw.tokenFile)?.trim() ?? "";
  return site && email && tokenFile ? { site, email, tokenFile } : null;
}
