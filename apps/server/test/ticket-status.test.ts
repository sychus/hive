import { describe, expect, it, vi } from "vitest";
import { parseJiraConfig, type JiraConfig } from "../src/tickets/jira.ts";
import { TicketStatusCache, parseStatuses } from "../src/tickets/status.ts";
import { parseTicketConfig } from "../src/tickets/tickets.ts";

const JIRA: JiraConfig = { site: "https://acme.atlassian.net", email: "dev@acme.com", tokenFile: "/secrets/jira-token" };
const TOKEN = "s3cret-token-value";

const issue = (key: string, name: string, category: string) => ({ key, fields: { status: { name, statusCategory: { key: category } } } });
const answer = (issues: unknown[], status = 200) => new Response(JSON.stringify({ issues }), { status });
const settle = () => new Promise((resolve) => setTimeout(resolve, 15));

/** A cache wired to a fake Jira, a fake token file and a clock the test moves. */
function setup(respond: (url: string, init: RequestInit) => Response | Promise<Response> = () => answer([]), token: string | null = TOKEN) {
  let t = 1_000_000;
  const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => respond(String(url), init ?? {}));
  const problems: (string | null)[] = [];
  const cache = new TicketStatusCache({
    fetchImpl: fetchImpl as unknown as typeof fetch,
    readToken: async () => token,
    now: () => t,
    ttlMs: 60_000,
    failureBackoffMs: 60_000,
    batchMs: 0,
    onProblem: (p) => problems.push(p),
  });
  return { cache, fetchImpl, problems, advance: (ms: number) => (t += ms) };
}

describe("parseJiraConfig", () => {
  it("keeps only the site's origin, and needs all three fields", () => {
    expect(parseJiraConfig({ site: "https://acme.atlassian.net/jira/software?x=1", email: "dev@acme.com", tokenFile: "~/.claude/hive/jira-token" })).toEqual({
      site: "https://acme.atlassian.net",
      email: "dev@acme.com",
      tokenFile: "~/.claude/hive/jira-token",
    });
    expect(parseJiraConfig({ site: "https://acme.atlassian.net", email: "dev@acme.com" })).toBeNull();
    expect(parseJiraConfig(null)).toBeNull();
  });

  it("refuses a site that isn't https or that carries credentials: that's where the token goes", () => {
    expect(parseJiraConfig({ ...JIRA, site: "http://acme.atlassian.net" })).toBeNull();
    expect(parseJiraConfig({ ...JIRA, site: "https://me:pw@acme.atlassian.net" })).toBeNull();
    expect(parseJiraConfig({ ...JIRA, site: "not a url" })).toBeNull();
  });

  it("refuses an email that can't be one (Basic auth splits on ':')", () => {
    expect(parseJiraConfig({ ...JIRA, email: "a:b@acme.com" })).toBeNull();
    expect(parseJiraConfig({ ...JIRA, email: "dev acme.com" })).toBeNull();
  });
});

describe("parseTicketConfig with jira", () => {
  it("carries the jira section only when it's complete", () => {
    expect(parseTicketConfig({ tickets: { prefixes: ["ATS"], jira: JIRA } }).jira).toEqual(JIRA);
    expect(parseTicketConfig({ tickets: { prefixes: ["ATS"], jira: { site: "https://acme.atlassian.net" } } })).toEqual({ prefixes: ["ATS"], url: null });
  });
});

describe("parseStatuses", () => {
  it("keeps the status name as Jira writes it and maps only the category", () => {
    const found = parseStatuses({ issues: [issue("ATS-1", "RTA - OTS", "indeterminate"), issue("ATS-2", "Backlog", "new"), issue("ATS-3", "Released", "done")] });
    expect(found.get("ATS-1")).toEqual({ name: "RTA - OTS", category: "in-progress" });
    expect(found.get("ATS-2")).toEqual({ name: "Backlog", category: "todo" });
    expect(found.get("ATS-3")).toEqual({ name: "Released", category: "done" });
  });

  it("a category it doesn't know is null, not a guess", () => {
    expect(parseStatuses({ issues: [issue("ATS-1", "Weird", "undefined")] }).get("ATS-1")).toEqual({ name: "Weird", category: null });
  });

  it("skips what's malformed instead of throwing", () => {
    const found = parseStatuses({ issues: [null, 7, { key: "ATS-1" }, { key: "ATS-2", fields: { status: {} } }, issue("ATS-3", "Done", "done")] });
    expect([...found.keys()]).toEqual(["ATS-3"]);
    expect(parseStatuses("nope").size).toBe(0);
  });

  it("caps an absurd status name", () => {
    expect(parseStatuses({ issues: [issue("ATS-1", "x".repeat(500), "new")] }).get("ATS-1")?.name).toHaveLength(60);
  });
});

describe("TicketStatusCache", () => {
  it("without a jira config it answers null and never touches the network", async () => {
    const { cache, fetchImpl } = setup();
    expect(cache.get("ATS-1", undefined)).toBeNull();
    await settle();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("answers at once with what it knows (nothing yet), then the status once Jira has answered", async () => {
    const { cache } = setup(() => answer([issue("ATS-1", "In Progress", "indeterminate")]));
    expect(cache.get("ATS-1", JIRA)).toBeNull();
    await settle();
    expect(cache.get("ATS-1", JIRA)).toEqual({ name: "In Progress", category: "in-progress" });
  });

  it("asks for every key of a refresh in one request, with the token only in the auth header", async () => {
    const { cache, fetchImpl } = setup(() => answer([]));
    cache.get("ATS-1", JIRA);
    cache.get("CAT5-2", JIRA);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0]!;
    const asked = new URL(String(url));
    expect(asked.origin).toBe("https://acme.atlassian.net");
    expect(asked.pathname).toBe("/rest/api/3/search/jql");
    expect(asked.searchParams.get("jql")).toBe("key in (ATS-1,CAT5-2)");
    expect(asked.searchParams.get("fields")).toBe("status");
    const headers = (init as RequestInit).headers as Record<string, string>;
    expect(headers.Authorization).toBe(`Basic ${Buffer.from(`dev@acme.com:${TOKEN}`).toString("base64")}`);
    expect(String(url)).not.toContain(TOKEN);
    // A redirect would take the credentials somewhere else.
    expect((init as RequestInit).redirect).toBe("error");
  });

  it("never puts something that isn't a ticket key into a query", async () => {
    const { cache, fetchImpl } = setup();
    cache.get("ats-1", JIRA);
    cache.get("ATS-1) OR project = SECRET", JIRA);
    cache.get("ATS-1; DROP", JIRA);
    await settle();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("doesn't ask again while fresh; after the TTL it keeps showing the old status while it refreshes", async () => {
    let name = "In Progress";
    const { cache, fetchImpl, advance } = setup(() => answer([issue("ATS-1", name, "indeterminate")]));
    cache.get("ATS-1", JIRA);
    await settle();
    advance(30_000);
    cache.get("ATS-1", JIRA);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    advance(31_000);
    name = "RTA - OTS";
    expect(cache.get("ATS-1", JIRA)?.name).toBe("In Progress");
    await settle();
    expect(cache.get("ATS-1", JIRA)?.name).toBe("RTA - OTS");
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("a key Jira doesn't return (no such issue, no permission) is unknown, and asked again only after the TTL", async () => {
    const { cache, fetchImpl, advance } = setup(() => answer([]));
    cache.get("ATS-404", JIRA);
    await settle();
    expect(cache.get("ATS-404", JIRA)).toBeNull();
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    advance(61_000);
    cache.get("ATS-404", JIRA);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("a failed lookup keeps the last status, pauses, and reports the reason once", async () => {
    let status = 200;
    const { cache, fetchImpl, problems, advance } = setup(() => (status === 200 ? answer([issue("ATS-1", "In Progress", "indeterminate")]) : answer([], status)));
    cache.get("ATS-1", JIRA);
    await settle();

    advance(61_000);
    status = 401;
    cache.get("ATS-1", JIRA);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(cache.get("ATS-1", JIRA)?.name).toBe("In Progress");
    expect(problems).toEqual(["Jira answered 401"]);

    // Paused: refreshes inside the backoff don't hit Jira, and don't repeat the report.
    advance(10_000);
    cache.get("ATS-1", JIRA);
    cache.get("ATS-1", JIRA);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(problems).toEqual(["Jira answered 401"]);

    // After the pause it tries again, and a good answer clears the problem.
    advance(61_000);
    status = 200;
    cache.get("ATS-1", JIRA);
    await settle();
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(problems).toEqual(["Jira answered 401", null]);
  });

  it("a network error doesn't throw into the snapshot", async () => {
    const { cache, problems } = setup(() => {
      throw new Error(`connect ECONNREFUSED while sending ${TOKEN}`);
    });
    expect(() => cache.get("ATS-1", JIRA)).not.toThrow();
    await settle();
    expect(cache.get("ATS-1", JIRA)).toBeNull();
    // The reason is ours, never the raw error: it could quote what was sent.
    expect(problems).toEqual(["couldn't reach Jira"]);
    expect(JSON.stringify(problems)).not.toContain(TOKEN);
  });

  it("an empty or missing token file makes no request and says why", async () => {
    const { cache, fetchImpl, problems } = setup(() => answer([]), null);
    cache.get("ATS-1", JIRA);
    await settle();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(problems).toEqual(["no token in the token file"]);
  });

  it("forgets everything when the site or account changes", async () => {
    const { cache } = setup(() => answer([issue("ATS-1", "In Progress", "indeterminate")]));
    cache.get("ATS-1", JIRA);
    await settle();
    expect(cache.get("ATS-1", JIRA)).not.toBeNull();
    expect(cache.get("ATS-1", { ...JIRA, site: "https://other.atlassian.net" })).toBeNull();
  });
});
