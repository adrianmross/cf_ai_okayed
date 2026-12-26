import { describe, expect, it } from "vitest";
import { inputRows, toolAnswer, toolNameOf, toolWords } from "../src/okayed/tool-part";

describe("what a tool part shows", () => {
  it("asks only when a person has to answer", () => {
    expect(toolAnswer("approval-requested", { id: "a" })).toBe("ask");
    expect(toolAnswer("approval-requested", { id: "a", isAutomatic: true })).toBeNull();
    expect(toolAnswer("input-streaming", undefined)).toBeNull();
    expect(toolAnswer("input-available", undefined)).toBeNull();
    expect(toolAnswer("output-available", undefined)).toBeNull();
  });

  it("shows the answer, and keeps it when the tool fails", () => {
    expect(toolAnswer("approval-responded", { id: "a", approved: true })).toBe("allowed");
    expect(toolAnswer("output-available", { id: "a", approved: true })).toBe("allowed");
    expect(toolAnswer("output-error", { id: "a", approved: true })).toBe("allowed");
    expect(toolAnswer("approval-responded", { id: "a", approved: false })).toBe("denied");
    expect(toolAnswer("output-denied", { id: "a", approved: false })).toBe("denied");
    expect(toolAnswer("output-denied", { id: "a", approved: false, isAutomatic: true })).toBe("denied");
  });

  it("never reads a missing answer as allowed", () => {
    expect(toolAnswer("approval-responded", { id: "a" })).toBeNull();
    expect(toolAnswer("output-available", { id: "a" })).toBeNull();
    expect(toolAnswer("something-new", { id: "a", approved: true })).toBeNull();
  });
});

describe("a tool's name and input", () => {
  it("names the tool of typed and dynamic parts", () => {
    expect(toolNameOf({ type: "tool-deleteFile" })).toBe("deleteFile");
    expect(toolNameOf({ type: "dynamic-tool", toolName: "delete_file" })).toBe("delete_file");
  });

  it("reads names as words", () => {
    for (const n of ["deleteFile", "delete_file", "delete-file"]) expect(toolWords(n)).toBe("delete file");
    expect(toolWords("mergePR")).toBe("merge PR");
    expect(toolWords("getURLForUser")).toBe("get URL for user");
  });

  it("shows all of the input", () => {
    const long = "x".repeat(5000);
    expect(inputRows({ path: long, force: true, ids: [1, 2] })).toEqual([["path", long], ["force", "true"], ["ids", "[\n  1,\n  2\n]"]]);
    expect(inputRows("rm -rf dist")).toEqual([["input", "rm -rf dist"]]);
    expect(inputRows(undefined)).toEqual([]);
  });
});
