import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { SessionView } from "@hive/contracts";
import { WatchStore } from "../src/actions/store.ts";
import { notifierArgs, routeNotification, transitionNotifications, type DesktopNotification } from "../src/notifications/notify.ts";

const s = (id: string, activity: SessionView["activity"], notify = true, extra: Partial<SessionView> = {}): SessionView =>
  ({
    sessionId: id,
    pid: 1,
    name: `s-${id}`,
    activity,
    notify,
    git: { repoName: "repo", repoRoot: "/r", branch: "main" },
    approvals: [],
    attention: null,
    ...extra,
  }) as SessionView;
const map = (...list: SessionView[]) => new Map(list.map((x) => [x.sessionId, x]));
const none = () => false;

describe("transitionNotifications", () => {
  it("says nothing on the first build, so a restart never replays old states", () => {
    expect(transitionNotifications(null, [s("a", "waiting_permission")], none)).toEqual([]);
  });

  it("notifies a watched session entering 'needs approval', with the command", () => {
    const next = s("a", "waiting_permission", true, {
      approvals: [{ id: "x", toolName: "Bash", headline: "gh pr merge 482", detail: "{}", questions: null, at: "" }],
    });
    const [n] = transitionNotifications(map(s("a", "working")), [next], none);
    expect(n).toMatchObject({ title: "Hive · s-a", subtitle: "Needs your approval", message: "gh pr merge 482", urgent: true });
  });

  it("stays quiet while the state doesn't change", () => {
    expect(transitionNotifications(map(s("a", "waiting_permission")), [s("a", "waiting_permission")], none)).toEqual([]);
  });

  it("ignores sessions whose checkbox is off", () => {
    expect(transitionNotifications(map(s("a", "working", false)), [s("a", "finished", false)], none)).toEqual([]);
  });

  it("covers question, finished and closed", () => {
    const subtitles = transitionNotifications(
      map(s("q", "working"), s("f", "working"), s("c", "idle")),
      [s("q", "waiting_input"), s("f", "finished"), s("c", "offline")],
      none,
    ).map((n) => n.subtitle);
    expect(subtitles).toEqual(["Waiting for your answer", "Finished its turn", "Session closed"]);
  });

  it("announces a watched session that ended, unless it was deleted from Hive on purpose", () => {
    expect(transitionNotifications(map(s("a", "idle")), [], none).map((n) => n.subtitle)).toEqual(["Session ended"]);
    expect(transitionNotifications(map(s("a", "idle")), [], () => true)).toEqual([]);
  });

  it("doesn't notify on going back to work", () => {
    expect(transitionNotifications(map(s("a", "finished")), [s("a", "working")], none)).toEqual([]);
  });
});

describe("WatchStore", () => {
  it("persists the checkbox per session", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "hive-watch-")), "watched.json");
    const a = new WatchStore(file);
    await a.set("one", true);
    await a.set("two", true);
    await a.set("two", false);
    const b = new WatchStore(file);
    expect(await b.has("one")).toBe(true);
    expect(await b.has("two")).toBe(false);
  });
});

describe("notifierArgs", () => {
  it("passes every value as its own argument, groups per session and opens Hive on it", () => {
    const args = notifierArgs(
      { sessionId: "abc", title: "Hive · x", subtitle: "Needs your approval", message: "rm -rf $(whoami) ; echo pwned", urgent: true },
      "http://127.0.0.1:5173/?session=abc",
    );
    expect(args).toEqual([
      "-title", "Hive · x",
      "-subtitle", "Needs your approval",
      "-message", "rm -rf $(whoami) ; echo pwned",
      "-sound", "Glass",
      "-group", "hive-abc",
      "-open", "http://127.0.0.1:5173/?session=abc",
    ]);
  });
});

describe("routeNotification", () => {
  const n: DesktopNotification = { sessionId: "a", title: "t", subtitle: "s", message: "m", urgent: true };

  it("falls back to the system notifier when no page can show it", () => {
    const system: DesktopNotification[] = [];
    expect(routeNotification(n, new Set(), (x) => system.push(x))).toBe("system");
    expect(system).toEqual([n]);
  });

  it("goes only to the page when one is connected: never both, so no duplicates", () => {
    const system: DesktopNotification[] = [];
    const page: DesktopNotification[] = [];
    expect(routeNotification(n, new Set([(x) => page.push(x)]), (x) => system.push(x))).toBe("page");
    expect(page).toEqual([n]);
    expect(system).toEqual([]);
  });
});
