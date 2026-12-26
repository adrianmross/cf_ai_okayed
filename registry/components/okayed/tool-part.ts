/**
 * How an AI SDK tool part reads as an approval: its state, its tool's name as words, and its input as rows. Pure, so it
 * can be tested without a browser. The types name only what's read, so parts from AI SDK 6 and 7 both fit.
 */

export interface ToolApprovalInfo {
  id: string;
  approved?: boolean;
  /** The person's reason, or a policy's, for the answer. */
  reason?: string;
  /** AI SDK 7: why the server's policy asks. */
  requestReason?: string;
  /** AI SDK 7: the server's policy answered, or is about to. Nobody should be asked. */
  isAutomatic?: boolean;
}

export type ToolAnswer = "ask" | "allowed" | "denied";

/** What to show for a tool part: the question, its answer, or nothing (no approval, or a policy is deciding). */
export function toolAnswer(state: string, approval: ToolApprovalInfo | undefined): ToolAnswer | null {
  if (!approval) return null;
  if (state === "approval-requested") return approval.isAutomatic ? null : "ask";
  if (state === "output-denied") return "denied";
  if (state === "approval-responded" || state === "output-available" || state === "output-error") {
    return approval.approved === undefined ? null : approval.approved ? "allowed" : "denied";
  }
  return null;
}

/** The tool a part calls: "tool-deleteFile" and a dynamic part both name "deleteFile". */
export function toolNameOf(part: { type: string; toolName?: string }): string {
  return part.toolName ?? part.type.replace(/^tool-/, "");
}

/** A tool's name as a verb phrase: "deleteFile", "delete_file" and "delete-file" are all "delete file". */
export function toolWords(name: string): string {
  return name
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .split(/[\s_\-.]+/)
    .filter(Boolean)
    .map((w) => (/^[A-Z\d]{2,}$/.test(w) ? w : w.toLowerCase()))
    .join(" ");
}

/** A tool's input as name and value rows. Strings are shown as they are, everything else as JSON. Nothing is cut. */
export function inputRows(input: unknown): [name: string, value: string][] {
  const show = (v: unknown) => (typeof v === "string" ? v : (JSON.stringify(v, null, 2) ?? String(v)));
  if (input === undefined || input === null) return [];
  if (typeof input !== "object" || Array.isArray(input)) return [["input", show(input)]];
  return Object.entries(input).map(([k, v]) => [k, show(v)]);
}
