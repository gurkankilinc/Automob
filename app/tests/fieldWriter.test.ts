import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createFieldWriter } from "../src/domain/fieldWriter.ts";

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("createFieldWriter", () => {
  it("sends writes one at a time and skips superseded values", async () => {
    const w = createFieldWriter("a");
    const sent: string[] = [];
    const releases: (() => void)[] = [];
    const send = (v: string) => () =>
      new Promise<string>((resolve) => {
        sent.push(v);
        releases.push(() => resolve(v));
      });
    const fail = () => assert.fail("beklenmeyen geri alma");
    void w.write(send("b"), { fail });
    await tick();
    void w.write(send("c"), { fail });
    const last = w.write(send("d"), { fail });
    await tick();
    assert.deepEqual(sent, ["b"]);
    releases[0]();
    await tick();
    assert.deepEqual(sent, ["b", "d"]);
    releases[1]();
    assert.equal(await last, true);
  });

  it("rolls back to the last confirmed value, not to the previous optimistic one", async () => {
    const w = createFieldWriter("a");
    const rollbacks: string[] = [];
    const on = { fail: (v: string) => void rollbacks.push(v) };
    await w.write(async () => "b", on);
    const failing = async (): Promise<string> => {
      throw new Error("ağ");
    };
    const first = w.write(failing, on);
    await tick();
    const second = w.write(failing, on);
    await first;
    assert.equal(await second, false);
    assert.equal(rollbacks.at(-1), "b");
  });
});
