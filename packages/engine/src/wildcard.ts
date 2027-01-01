const LINE_END = new Set(["\n", "\r", "\u2028", "\u2029"]);

/**
 * Whether `text` fits `pattern` from end to end. A lone `*` is any run of characters `one` accepts, and two or more
 * together are any run at all (on one line). The work grows with the two lengths multiplied, never faster, so no
 * pattern or text can hold things up the way a backtracking regular expression can.
 */
export function wildcard(pattern: string, text: string, one: (c: string) => boolean = () => true): boolean {
  const parts = pattern.match(/\*+|[^*]/g) ?? [];
  if (parts.filter((p) => p[0] !== "*").length > text.length) return false;
  // at[i]: the pattern so far fits the first i characters.
  let at = new Array<boolean>(text.length + 1).fill(false);
  at[0] = true;
  for (const p of parts) {
    const next = new Array<boolean>(text.length + 1).fill(false);
    let any = false;
    for (let i = 0; i <= text.length; i++) {
      const c = text[i - 1];
      if (p[0] !== "*") next[i] = i > 0 && at[i - 1]! && c === p;
      else next[i] = at[i]! || (i > 0 && next[i - 1]! && !LINE_END.has(c!) && (p.length > 1 || one(c!)));
      any ||= next[i]!;
    }
    if (!any) return false;
    at = next;
  }
  return at[text.length]!;
}
