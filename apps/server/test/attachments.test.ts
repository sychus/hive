import { mkdtemp, readFile, stat, utimes, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { ATTACHMENT_LIMITS, REASON } from "@hive/contracts";
import { allowedOrigins } from "../src/actions/guard.ts";
import { createApp, type Actions } from "../src/http/app.ts";
import { decodeAttachments, pruneUploads, safeFileName, saveAttachments, withAttachmentPaths } from "../src/actions/attachments.ts";

const b64 = (s: string | Buffer) => Buffer.from(s).toString("base64");
const SESSION = "00000000-0000-0000-0000-000000000001";

describe("safeFileName", () => {
  it("drops any folder part, so a name can't climb out", () => {
    expect(safeFileName("../../etc/passwd")).toBe("passwd");
    expect(safeFileName("C:\\Users\\x\\shot.png")).toBe("shot.png");
  });
  it("leaves only characters that need no quoting in a terminal", () => {
    expect(safeFileName("my shot; rm -rf $HOME.png")).toBe("my_shot_rm_-rf_HOME.png");
  });
  it("never starts with a dot and never ends up empty", () => {
    expect(safeFileName(".env")).toBe("env");
    expect(safeFileName("///")).toBe("file");
    expect(safeFileName(42)).toBe("file");
  });
});

describe("decodeAttachments", () => {
  it("accepts no attachments", () => {
    expect(decodeAttachments(undefined)).toEqual({ ok: true, files: [] });
  });
  it("decodes name and bytes", () => {
    const r = decodeAttachments([{ name: "a.txt", data: b64("hola") }]);
    expect(r.ok && r.files[0]?.bytes.toString()).toBe("hola");
  });
  it("rejects malformed input", () => {
    expect(decodeAttachments("x")).toEqual({ ok: false, code: REASON.BAD_ATTACHMENT });
    expect(decodeAttachments([null])).toEqual({ ok: false, code: REASON.BAD_ATTACHMENT });
    expect(decodeAttachments([{ name: "a", data: "not base64!" }])).toEqual({ ok: false, code: REASON.BAD_ATTACHMENT });
    expect(decodeAttachments([{ name: "a", data: "" }])).toEqual({ ok: false, code: REASON.BAD_ATTACHMENT });
  });
  it("limits the number of files", () => {
    const many = Array.from({ length: ATTACHMENT_LIMITS.MAX_FILES + 1 }, () => ({ name: "a", data: b64("x") }));
    expect(decodeAttachments(many)).toEqual({ ok: false, code: REASON.TOO_MANY_ATTACHMENTS });
  });
  it("limits one file and the total", () => {
    const big = b64(Buffer.alloc(ATTACHMENT_LIMITS.MAX_FILE_BYTES + 1024));
    expect(decodeAttachments([{ name: "big", data: big }])).toEqual({ ok: false, code: REASON.ATTACHMENT_TOO_BIG });
    const chunk = b64(Buffer.alloc(ATTACHMENT_LIMITS.MAX_FILE_BYTES));
    expect(decodeAttachments([1, 2, 3].map(() => ({ name: "c", data: chunk })))).toEqual({ ok: false, code: REASON.ATTACHMENT_TOO_BIG });
  });
});

describe("saveAttachments", () => {
  it("writes owner-only files inside the session folder and can undo", async () => {
    const root = await mkdtemp(join(tmpdir(), "hive-up-"));
    const saved = await saveAttachments(root, SESSION, [
      { name: "a.txt", bytes: Buffer.from("uno") },
      { name: "a.txt", bytes: Buffer.from("dos") },
    ]);
    expect(saved.paths[0]!.startsWith(join(root, SESSION))).toBe(true);
    expect(saved.paths[1]).not.toBe(saved.paths[0]);
    expect((await readFile(saved.paths[0]!)).toString()).toBe("uno");
    expect((await readFile(saved.paths[1]!)).toString()).toBe("dos");
    expect(((await stat(saved.paths[0]!)).mode & 0o777).toString(8)).toBe("600");
    await saved.remove();
    await expect(stat(dirname(saved.paths[0]!))).rejects.toThrow();
  });

  it("keeps two batches with the same file name apart", async () => {
    const root = await mkdtemp(join(tmpdir(), "hive-up-"));
    const one = await saveAttachments(root, SESSION, [{ name: "s.png", bytes: Buffer.from("1") }]);
    const two = await saveAttachments(root, SESSION, [{ name: "s.png", bytes: Buffer.from("2") }]);
    expect(one.paths[0]).not.toBe(two.paths[0]);
  });
});

describe("pruneUploads", () => {
  it("removes folders older than a week and keeps recent ones", async () => {
    const root = await mkdtemp(join(tmpdir(), "hive-up-"));
    const old = await saveAttachments(root, "old-session-1", [{ name: "a", bytes: Buffer.from("x") }]);
    await saveAttachments(root, "new-session-1", [{ name: "a", bytes: Buffer.from("x") }]);
    const longAgo = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000);
    await utimes(join(root, "old-session-1"), longAgo, longAgo);
    await pruneUploads(root);
    expect(await readdir(root)).toEqual(["new-session-1"]);
    expect(old.paths).toHaveLength(1);
  });
  it("doesn't fail when there's no uploads folder", async () => {
    await expect(pruneUploads(join(tmpdir(), "hive-does-not-exist"))).resolves.toBeUndefined();
  });
});

describe("POST /message with attachments", () => {
  const sendMessage = vi.fn(async () => ({ ok: true as const }));
  const service = { current: () => null, build: async () => ({}) as never, subscribe: () => () => {} };
  const app = createApp(service as never, 4777, { sendMessage } as unknown as Actions, allowedOrigins(5173, 4777), null);
  const post = (body: string) =>
    app.request(
      new Request(`http://127.0.0.1:4777/api/sessions/${SESSION}/message`, {
        method: "POST",
        headers: { host: "127.0.0.1:4777", origin: "http://localhost:5173", "content-type": "application/json" },
        body,
      }),
    );

  it("forwards the attachments to the action", async () => {
    const attachments = [{ name: "a.txt", data: b64("hola") }];
    const res = await post(JSON.stringify({ text: "mirá", attachments }));
    expect(res.status).toBe(200);
    expect(sendMessage).toHaveBeenCalledWith(SESSION, "mirá", attachments);
  });

  it("cuts off a body bigger than the allowed files could ever be", async () => {
    const res = await post(JSON.stringify({ text: "x", pad: "a".repeat(33 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(((await res.json()) as { code: string }).code).toBe(REASON.ATTACHMENT_TOO_BIG);
  });
});

describe("withAttachmentPaths", () => {
  it("leaves a plain message alone", () => {
    expect(withAttachmentPaths("hola", [])).toBe("hola");
  });
  it("appends the paths, with a default text for files alone", () => {
    expect(withAttachmentPaths("mirá esto", ["/a/b.png"])).toBe("mirá esto Attached: /a/b.png");
    expect(withAttachmentPaths("", ["/a/b.png"])).toBe("Please look at the attached file(s). Attached: /a/b.png");
  });
});
