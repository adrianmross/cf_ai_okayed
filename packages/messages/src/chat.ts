import { DENY, REVIEW, linkOf, wordsOf, type Ask, type Options } from "./ask.ts";

// In each of these "Review" is a link, and "Don't allow" comes back to your app with the request's id. Anyone who can
// see the message can press it, so check who did before you deny.

const slackText = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const plain = (text: string) => ({ type: "plain_text" as const, text, emoji: false });

/** For Slack: the `text` and `blocks` of `chat.postMessage`, or of `chat.update` once it's answered. */
export function slack(ask: Ask, o: Options = {}) {
  const w = wordsOf(ask, o);
  const text = slackText(`${w.title}: ${w.line}`);
  if (!w.open) return { text, blocks: [{ type: "context" as const, elements: [plain(`${w.title} · ${w.line}`)] }] };
  return {
    text,
    blocks: [
      { type: "context" as const, elements: [plain(w.title)] },
      { type: "header" as const, text: plain(w.line) },
      // Plain text, so nothing an agent writes becomes a link or a mention.
      ...[w.warning, w.items.map((i) => `• ${i}`).join("\n"), w.reason && `“${w.reason}”`].flatMap((t) => (t ? [{ type: "section" as const, text: plain(t) }] : [])),
      ...(w.limits ? [{ type: "context" as const, elements: [plain(w.limits)] }] : []),
      {
        type: "actions" as const,
        elements: [
          { type: "button" as const, action_id: "okayed.review", style: "primary" as const, text: plain(REVIEW), url: linkOf(ask) },
          ...(w.deny ? [{ type: "button" as const, action_id: "okayed.deny", text: plain(DENY), value: ask.id }] : []),
        ],
      },
    ],
  };
}

// A heading, a list or a quote starts a line, and nothing here does.
const discordText = (s: string) => s.replace(/([\\*_~`|[\]()<:])/g, "\\$1");
const COLORS = { ask: 0x3b5bdb, high: 0xc92a2a, done: 0x868e96 };

/** For Discord: the body that creates a message, or edits it once it's answered. */
export function discord(ask: Ask, o: Options = {}) {
  const w = wordsOf(ask, o);
  const said = [w.warning && `**${discordText(w.warning)}**`, w.items.map((i) => `• ${discordText(i)}`).join("\n"), w.reason && `“${discordText(w.reason)}”`].filter(Boolean).join("\n\n");
  return {
    embeds: [{
      author: { name: w.title },
      title: discordText(w.line),
      ...(said ? { description: said } : {}),
      ...(w.limits ? { footer: { text: w.limits } } : {}),
      color: !w.open ? COLORS.done : w.high ? COLORS.high : COLORS.ask,
    }],
    components: w.open ? [{
      type: 1,
      components: [
        { type: 2, style: 5, label: REVIEW, url: linkOf(ask) },
        ...(w.deny ? [{ type: 2, style: 2, label: DENY, custom_id: `okayed.deny:${ask.id}`.slice(0, 100) }] : []),
      ],
    }] : [],
    allowed_mentions: { parse: [] as string[] },
  };
}

const run = (text: string, more: object = {}) => ({ type: "RichTextBlock" as const, inlines: [{ type: "TextRun" as const, text, ...more }] });

/** For Microsoft Teams, and anything else that shows Adaptive Cards. */
export function teams(ask: Ask, o: Options = {}) {
  const w = wordsOf(ask, o);
  return {
    type: "AdaptiveCard" as const,
    $schema: "http://adaptivecards.io/schemas/adaptive-card.json",
    version: "1.4",
    fallbackText: `${w.title}: ${w.line}`,
    // Runs of text, which take no markdown.
    body: [
      run(w.title, { size: "Small", isSubtle: true }),
      run(w.line, w.open ? { size: "Medium", weight: "Bolder" } : {}),
      ...(w.warning ? [run(w.warning, { color: "Attention" })] : []),
      ...w.items.map((i) => run(`• ${i}`)),
      ...(w.reason ? [run(`“${w.reason}”`)] : []),
      ...(w.limits ? [run(w.limits, { size: "Small", isSubtle: true })] : []),
    ],
    actions: w.open ? [
      { type: "Action.OpenUrl" as const, title: REVIEW, url: linkOf(ask) },
      ...(w.deny ? [{ type: "Action.Submit" as const, title: DENY, data: { okayed: "deny", id: ask.id } }] : []),
    ] : [],
  };
}

const markdown = (s: string) => s.replace(/([\\`*_{}[\]()<>~|!-])/g, "\\$1").replace(/@/g, "@<!-- -->");

/** For a comment on a GitHub issue or pull request, or anywhere else that takes its markdown. */
export function github(ask: Ask, o: Options = {}): string {
  const w = wordsOf(ask, o);
  if (!w.open) return `**${w.title}:** ${markdown(w.line)}`;
  return [
    `**${markdown(w.title)}:** ${markdown(w.line)}`,
    w.warning && markdown(w.warning),
    w.items.map((i) => `- ${markdown(i)}`).join("\n"),
    w.reason && `> ${markdown(w.reason)}`,
    `[${REVIEW} in okayed](${linkOf(ask).replace(/\(/g, "%28").replace(/\)/g, "%29")})${w.limits ? ` · ${markdown(w.limits)}` : ""}`,
  ].filter(Boolean).join("\n\n");
}
