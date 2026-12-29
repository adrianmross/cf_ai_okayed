import { DENY, REVIEW, linkOf, wordsOf, type Ask, type Options } from "./ask.ts";

const bodyOf = (ask: Ask, o: Options) => {
  const w = wordsOf(ask, o);
  return [w.line, w.warning, ...w.items.map((i) => `• ${i}`), w.reason && `“${w.reason}”`].filter(Boolean).join("\n");
};

/** For a browser or desktop: what a service worker passes to `showNotification(title, options)`. */
export function notification(ask: Ask, o: Options = {}) {
  const w = wordsOf(ask, o);
  return {
    title: w.title,
    options: {
      body: bodyOf(ask, o),
      // The same tag, so the answer takes the question's place.
      tag: `okayed-${ask.id}`,
      requireInteraction: w.open && !!ask.high,
      silent: !w.open,
      data: { id: ask.id, url: linkOf(ask) },
      actions: w.open ? [{ action: "review", title: REVIEW }, ...(w.deny ? [{ action: "deny", title: DENY }] : [])] : [],
    },
  };
}

/**
 * For an iPhone and its watch: the payload for Apple's push service. The app registers the category's two buttons:
 * `review`, which opens it, and `deny`, which needs the phone unlocked.
 */
export function apns(ask: Ask, o: Options = {}) {
  const w = wordsOf(ask, o);
  return {
    aps: {
      alert: { title: w.title, body: bodyOf(ask, o) },
      category: !w.open ? "okayed.answered" : w.deny ? "okayed.ask" : "okayed.several",
      "thread-id": "okayed",
      "interruption-level": !w.open ? "passive" : ask.high ? "time-sensitive" : "active",
      ...(w.open ? { sound: "default" } : {}),
    },
    id: ask.id,
    url: linkOf(ask),
  };
}
