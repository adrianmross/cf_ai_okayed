import { REVIEW, linkOf, wordsOf, type Ask, type Options } from "./ask.ts";

const html = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

/**
 * An email, as HTML and as text. It has one link and no "Don't allow": mail scanners open every link in a message, and
 * would answer for you. Leaving it alone is a no, since a request expires.
 */
export function email(ask: Ask, o: Options = {}): { subject: string; html: string; text: string } {
  const w = wordsOf(ask, o);
  const url = linkOf(ask);
  const p = (text: string, style = "") => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5;${style}">${text}</p>`;
  const inside = [
    `<p class="soft" style="margin:0 0 6px;font-size:13px;color:#667085">${html(w.title)}</p>`,
    `<h1 style="margin:0 0 14px;font-size:21px;line-height:1.3;font-weight:650;letter-spacing:-0.01em">${html(w.line)}</h1>`,
    w.warning && p(html(w.warning), "color:#c92a2a;font-weight:600"),
    w.items.length && `<ul style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:1.6">${w.items.map((i) => `<li>${html(i)}</li>`).join("")}</ul>`,
    w.reason && p(`“${html(w.reason)}”`),
    w.open && `<a href="${html(url)}" style="display:inline-block;margin:6px 0 16px;padding:12px 26px;border-radius:999px;background:#3451d1;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none">${REVIEW}</a>`,
    w.open && `<p class="soft" style="margin:0;font-size:13px;line-height:1.5;color:#667085">${w.limits ? `${html(w.limits)}. ` : ""}Opening this allows nothing. If you do nothing, it isn't allowed.</p>`,
  ].filter(Boolean).join("\n");
  return {
    subject: w.open ? w.line : `${w.title}: ${w.line}`,
    html: `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light dark"><title>${html(w.line)}</title>
<style>@media (prefers-color-scheme:dark){.page{background:#0b0e14!important}.card{background:#151922!important;color:#eef1f6!important;border-color:#262c38!important}.soft{color:#98a2b3!important}}</style></head>
<body class="page" style="margin:0;background:#f5f7fb"><table class="page" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f7fb"><tr><td align="center" style="padding:24px 14px">
<table class="card" role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:460px;background:#ffffff;color:#10131a;border:1px solid #e4e8f0;border-radius:20px"><tr><td style="padding:24px;${FONT}">
${inside}
</td></tr></table></td></tr></table></body></html>`,
    text: [w.title, w.line, w.warning, ...w.items.map((i) => `- ${i}`), w.reason && `"${w.reason}"`, w.open && `${REVIEW}: ${url}`, w.open && `${w.limits ? `${w.limits}. ` : ""}Opening this allows nothing. If you do nothing, it isn't allowed.`].filter(Boolean).join("\n\n"),
  };
}
