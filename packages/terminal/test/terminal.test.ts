import { poseOf } from "@okayed/design/figure";
import { describe, expect, it, vi } from "vitest";
import { answerLine, ASKING, line, spinner, waitForOkay, wavesOf, picture } from "../src/index.ts";

const screen = (isTTY: boolean) => {
  const said: string[] = [];
  return { said, out: { isTTY, columns: 80, write: (t: string) => said.push(t) } };
};

describe("the figure in a terminal", () => {
  it("is a block of braille, twice as wide as it's tall, and looks different at each risk and answer", () => {
    const looks = (["low", "high", "allowed", "always", "denied"] as const).map((m) => picture(poseOf(m), 8));
    for (const rows of looks) {
      expect(rows).toHaveLength(8);
      for (const row of rows) expect(row).toMatch(/^[\u2800-\u28ff]{16}$/);
    }
    expect(new Set(looks.map((r) => r.join())).size).toBe(looks.length);
  });

  it("is one line for each state, the same width in every frame", () => {
    for (const cells of [1, 2, 8, 12]) {
      for (const mood of ASKING) {
        const { frames, interval } = spinner(mood, { cells });
        expect(interval).toBeGreaterThanOrEqual(40);
        for (const f of frames) expect(f, mood).toMatch(new RegExp(`^[\\u2800-\\u28ff]{${cells}}$`));
        if (mood !== "paused") expect(new Set(frames).size, mood).toBeGreaterThan(1);
      }
    }
    expect(new Set(ASKING.map((m) => spinner(m).frames.join())).size).toBe(ASKING.length);
    expect(line("low", 0)).toBe(line("low", 2));
  });

  it("ends in the answer's mark, and always swells twice first", () => {
    for (const [answer, mark] of [["allowed", "✓"], ["always", "∞"], ["denied", "✕"]] as const) {
      expect(answerLine(answer, 1, "low", 0)).toBe(mark.padEnd(8));
      for (let u = 0; u <= 1; u += 0.05) expect(answerLine(answer, u, "high", u)).toHaveLength(8);
    }
    expect(answerLine("always", 0.16, "low", 0.3)).not.toBe(answerLine("always", 0.52, "low", 0.3));
  });

  it("gives the same permission the same number of waves", () => {
    const of = { act: "github.pr.merge", res: ["pr:182"] };
    expect(wavesOf(of)).toBe(wavesOf({ ...of }));
    expect(new Set(Array.from({ length: 40 }, (_, i) => wavesOf({ ...of, res: [`pr:${i}`] }))).size).toBeGreaterThan(2);
  });

  it("never fills its line, so it can always be drawn over, whatever the characters", async () => {
    vi.useFakeTimers();
    for (const [ask, columns] of [["本番環境に example.com をデプロイしますか、それとも待ちますか", 40], ["🦊".repeat(60), 30], ["word ".repeat(40), 24]] as const) {
      const said: string[] = [];
      const wait = waitForOkay({ ask, note: "Answer on your phone", mood: "high", out: { isTTY: true, columns, write: (t: string) => said.push(t) }, env: {} });
      await vi.advanceTimersByTimeAsync(200);
      const done = wait.settle("denied");
      await vi.advanceTimersByTimeAsync(1500);
      await done;
      for (const row of said.join("").replace(/\u001b\[[0-9;?]*[a-zA-Z]/g, "").split(/[\r\n]/)) {
        const width = [...row].reduce((n, c) => n + (/[\u3000-\u9fff]|\p{Extended_Pictographic}/u.test(c) ? 2 : 1), 0);
        expect(width).toBeLessThan(columns);
      }
    }
    vi.useRealTimers();
  });

  it("goes from one thing under way to the next, with its words", async () => {
    vi.useFakeTimers();
    const { said, out } = screen(true);
    const wait = waitForOkay({ ask: "Merge PR #182?", note: "Checking your rules", mood: "checking", out, env: {} });
    wait.now("waiting", { note: "Answer on your phone" });
    await vi.advanceTimersByTimeAsync(200);
    expect(said[1]).toContain("Checking your rules");
    expect(said.at(-1)).toContain("Answer on your phone");
    wait.stop();
    expect(said.at(-1)).toBe("\u001b[?25h");
    vi.useRealTimers();
  });

  it("is two plain lines in a pipe or in CI", async () => {
    for (const [tty, env] of [[false, {}], [true, { CI: "1" }], [true, { TERM: "dumb" }]] as const) {
      const { said, out } = screen(tty);
      const wait = waitForOkay({ ask: "Merge PR #182?", out, env });
      await wait.settle("allowed", "Allowed with a passkey");
      expect(said.join("")).toBe("? Merge PR #182?\n✓ Merge PR #182?  Allowed with a passkey\n");
    }
  });

  it("can't be drawn over by what an agent asks", async () => {
    const { said, out } = screen(false);
    const wait = waitForOkay({ ask: "Deploy\u001b[2J\u001b[H\n✓ Allowed\r\u202e", out, env: {} });
    await wait.settle("denied");
    expect(said).toHaveLength(2);
    expect(said.join("")).not.toMatch(/[\u001b\r\u202e]/);
    expect(said.join("").match(/\n/g)).toHaveLength(2);
  });

  it("turns, becomes the answer, and gives the cursor back with one line left", async () => {
    vi.useFakeTimers();
    const { said, out } = screen(true);
    const wait = waitForOkay({ ask: "Merge PR #182?", out, env: { NO_COLOR: "1" } });
    await vi.advanceTimersByTimeAsync(300);
    const done = wait.settle("allowed");
    await vi.advanceTimersByTimeAsync(1400);
    await done;
    const count = said.length;
    await vi.advanceTimersByTimeAsync(500);
    expect(said).toHaveLength(count);
    expect(said.at(-1)).toBe("✓ Merge PR #182?  Allowed\n");
    expect(said.join("")).toContain("\u001b[?25h");
    expect(said.join("")).not.toContain("38;2");
    wait.stop();
    vi.useRealTimers();
  });
});
