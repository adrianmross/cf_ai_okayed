import { Button } from "../ui/button";
import { cn } from "../lib/utils";
import { ArrowDownIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { useCallback, useEffect, useRef } from "react";
import { StickToBottom, useStickToBottomContext } from "use-stick-to-bottom";

export type ConversationProps = ComponentProps<typeof StickToBottom>;

export const Conversation = ({ className, ...props }: ConversationProps) => (
  <StickToBottom
    className={cn("relative flex-1 overflow-y-hidden", className)}
    initial="smooth"
    resize="smooth"
    role="log"
    {...props}
  />
);

export type ConversationContentProps = ComponentProps<
  typeof StickToBottom.Content
>;

export const ConversationContent = ({
  className,
  ...props
}: ConversationContentProps) => (
  <StickToBottom.Content
    className={cn("flex flex-col gap-8 p-4", className)}
    {...props}
  />
);

/**
 * Keeps the end in view when the space for the conversation changes (a keyboard comes or goes, the message box grows),
 * and goes there when the person says something. `sent`: how many messages they've sent.
 */
export const ConversationKeepEnd = ({ sent }: { sent: number }) => {
  const { isAtBottom, scrollRef, scrollToBottom } = useStickToBottomContext();
  const atEnd = useRef(isAtBottom);
  atEnd.current = isAtBottom;
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let again: ReturnType<typeof setTimeout>;
    const size = new ResizeObserver(() => {
      if (!atEnd.current) return;
      scrollToBottom("instant");
      // More room moves the scroll back by itself, which reads as the person scrolling up and stops it following.
      clearTimeout(again);
      again = setTimeout(() => scrollToBottom("instant"), 60);
    });
    size.observe(el);
    return () => {
      clearTimeout(again);
      size.disconnect();
    };
  }, [scrollRef, scrollToBottom]);
  const before = useRef(sent);
  useEffect(() => {
    if (sent > before.current) scrollToBottom();
    before.current = sent;
  }, [sent, scrollToBottom]);
  return null;
};

export type ConversationEmptyStateProps = ComponentProps<"div"> & {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
};

export const ConversationEmptyState = ({
  className,
  title = "No messages yet",
  description = "Start a conversation to see messages here",
  icon,
  children,
  ...props
}: ConversationEmptyStateProps) => (
  <div
    className={cn(
      "flex size-full flex-col items-center justify-center gap-3 p-8 text-center",
      className
    )}
    {...props}
  >
    {children ?? (
      <>
        {icon && <div className="text-muted-foreground">{icon}</div>}
        <div className="space-y-1">
          <h3 className="font-medium text-sm">{title}</h3>
          {description && (
            <p className="text-muted-foreground text-sm">{description}</p>
          )}
        </div>
      </>
    )}
  </div>
);

export type ConversationScrollButtonProps = ComponentProps<typeof Button>;

export const ConversationScrollButton = ({
  className,
  ...props
}: ConversationScrollButtonProps) => {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();

  const handleScrollToBottom = useCallback(() => {
    scrollToBottom();
  }, [scrollToBottom]);

  return (
    !isAtBottom && (
      <Button
        className={cn(
          "absolute bottom-4 left-[50%] translate-x-[-50%] rounded-full dark:bg-background dark:hover:bg-muted",
          className
        )}
        onClick={handleScrollToBottom}
        size="icon"
        type="button"
        variant="outline"
        {...props}
      >
        <ArrowDownIcon className="size-4" />
      </Button>
    )
  );
};
