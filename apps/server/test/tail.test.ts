import { appendFile, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FileTail } from "../src/shared/tail.ts";

describe("FileTail", () => {
  it("returns only new complete lines and buffers a partial one", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "hive-tail-")), "t.jsonl");
    await writeFile(file, '{"a":1}\n{"b":');
    const tail = new FileTail(file);
    expect((await tail.read()).lines).toEqual(['{"a":1}']);
    await appendFile(file, '2}\n');
    expect((await tail.read()).lines).toEqual(['{"b":2}']);
    expect((await tail.read()).lines).toEqual([]);
  });

  it("signals a reset when the file is truncated", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "hive-tail-")), "t.jsonl");
    await writeFile(file, "one\ntwo\n");
    const tail = new FileTail(file);
    await tail.read();
    await writeFile(file, "x\n");
    const r = await tail.read();
    expect(r.reset).toBe(true);
    expect(r.lines).toEqual(["x"]);
  });
});
