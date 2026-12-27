import { poseOf } from "@okayed/design/figure";
import { describe, expect, it, vi } from "vitest";
import { picture, waitForOkay } from "../src/index.ts";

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
