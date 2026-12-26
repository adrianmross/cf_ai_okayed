"use client";

// The same exports and props as AI Elements' Confirmation (vercel/ai-elements, Apache-2.0), drawn as okayed's approval
// card. It lands on components/ai-elements/confirmation.tsx, so code that imports that file keeps working.
import type { DynamicToolUIPart, ToolUIPart } from "ai";
import { createContext, useContext, type ComponentProps, type ReactNode } from "react";
import { ApprovalCard, type ApprovalCardProps, type ApprovalState } from "@/components/okayed/approval";
import { Button } from "@/components/ui/button";
import { Smooth } from "@/components/ui/smooth";
import { cn } from "@/lib/utils";
import { inputRows, toolAnswer, toolNameOf, toolWords, type ToolAnswer, type ToolApprovalInfo } from "@/components/okayed/tool-part";

const Answer = createContext<ToolAnswer | null>(null);

function useAnswer(): ToolAnswer {
  const answer = useContext(Answer);
  if (!answer) throw new Error("Confirmation components must be used within Confirmation");
  return answer;
}

export type ConfirmationProps = ComponentProps<"div"> & {
  approval?: ToolUIPart["approval"];
  state: ToolUIPart["state"];
  /** "destructive" gives it the red edge of a high-risk request. */
  variant?: "default" | "destructive" | null;
};

/** The card. It shows nothing until there's something to ask, or while the server's own policy is answering. */
export const Confirmation = ({ approval, state, variant, className, children, ...props }: ConfirmationProps) => {
  const answer = toolAnswer(state, approval as ToolApprovalInfo | undefined);
  if (!answer) return null;
  return (
    <Answer.Provider value={answer}>
      <div
        className={cn(
          "w-full max-w-md animate-rise rounded-[26px] border bg-card p-5 text-card-foreground transition-[box-shadow,border-color] duration-500",
          answer === "ask" && (variant === "destructive" ? "border-deny/35 shadow-danger" : "shadow-sheet"),
          className,
        )}
        {...props}
      >
        <Smooth>
          <div className="flex flex-col gap-4">{children}</div>
        </Smooth>
      </div>
    </Answer.Provider>
  );
};

export type ConfirmationTitleProps = ComponentProps<"div">;

export const ConfirmationTitle = ({ className, ...props }: ConfirmationTitleProps) => {
  const answer = useAnswer();
  return <div className={cn("min-w-0 break-words [&_svg]:mr-2 [&_svg]:inline", answer === "ask" && "font-semibold text-[19px] leading-snug tracking-tight", className)} {...props} />;
};

export interface ConfirmationRequestProps {
  children?: ReactNode;
}

export const ConfirmationRequest = ({ children }: ConfirmationRequestProps) => (useAnswer() === "ask" ? children : null);

export interface ConfirmationAcceptedProps {
  children?: ReactNode;
}

/** Shown once it's allowed, and kept if the tool then fails. */
export const ConfirmationAccepted = ({ children }: ConfirmationAcceptedProps) => (useAnswer() === "allowed" ? children : null);

export interface ConfirmationRejectedProps {
  children?: ReactNode;
}

export const ConfirmationRejected = ({ children }: ConfirmationRejectedProps) => (useAnswer() === "denied" ? children : null);

export type ConfirmationActionsProps = ComponentProps<"div">;

export const ConfirmationActions = ({ className, ...props }: ConfirmationActionsProps) =>
  useAnswer() === "ask" ? <div className={cn("flex items-center gap-2", className)} {...props} /> : null;

export type ConfirmationActionProps = ComponentProps<typeof Button>;

export const ConfirmationAction = ({ className, ...props }: ConfirmationActionProps) => (
  <Button type="button" className={cn("h-11 flex-1 rounded-xl text-[15px]", className)} {...props} />
);

export interface ConfirmationCardProps
  extends Partial<Pick<ApprovalCardProps, "agent" | "act" | "res" | "words" | "risk" | "why" | "what" | "method" | "service" | "serviceIcon" | "flow" | "layout" | "aura" | "detailsOpen" | "className">> {
  /** The message part of the tool call. */
  part: ToolUIPart | DynamicToolUIPart;
  /** Takes useChat's `addToolApprovalResponse` as it is. */
  onRespond: (response: { id: string; approved: boolean }) => unknown;
}

const STATES: Record<ToolAnswer, ApprovalState> = { ask: "pending", allowed: "approved", denied: "denied" };

/**
 * The whole approval card for a tool call, from its part alone: `<ConfirmationCard part={part} onRespond={addToolApprovalResponse} />`.
 * It asks in the tool's own name and shows the exact input. Say it better with `words`, or with okayed's `act` and
 * `res`; then the input waits in Details.
 */
export function ConfirmationCard({ part, onRespond, agent = "assistant", act, res, words, risk = "medium", why, service, detailsOpen, ...card }: ConfirmationCardProps) {
  const approval = part.approval as ToolApprovalInfo | undefined;
  const answer = toolAnswer(part.state, approval);
  if (!answer || !approval) return null;
  const name = toolNameOf(part);
  const described = !!words || !!res?.length;
  const rows = inputRows(part.input);
  const by = approval.isAutomatic ? "automatically" : "by you";
  return (
    <ApprovalCard
      {...card}
      agent={agent}
      act={act ?? name}
      res={res ?? []}
      words={words ?? (res?.length ? undefined : { verb: toolWords(name) })}
      service={service ?? (act ? undefined : "Tool call")}
      risk={risk}
      why={why ?? approval.requestReason}
      uses={1}
      when={[]}
      state={STATES[answer]}
      passkey="unsupported"
      approvedVia={by}
      paidNote={`Allowed ${by}`}
      about="Allowing runs this one call, with exactly this input."
      detailsOpen={detailsOpen ?? !described}
      details={
        rows.length > 0 && (
          <dl className="space-y-2 text-sm">
            {rows.map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted-foreground text-xs">{k}</dt>
                <dd className="max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[13px]">{v}</dd>
              </div>
            ))}
          </dl>
        )
      }
      onApprove={() => onRespond({ id: approval.id, approved: true })}
      onDeny={() => onRespond({ id: approval.id, approved: false })}
    />
  );
}
