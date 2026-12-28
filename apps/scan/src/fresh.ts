// A phone keeps a page open for days, and an open page is the build it was loaded from. So the page asks now and
// then, and whenever it comes back into view, whether the site has been built again, and loads the new one if so.

const mine = document.querySelector('script[type="module"][src]')?.getAttribute("src");

async function check() {
  // While developing, the script has no build's name in it, and there's nothing to compare.
  if (document.visibilityState !== "visible" || !mine?.includes("assets/")) return;
  try {
    const page = await (await fetch("./index.html", { cache: "no-store" })).text();
    const theirs = /<script[^>]+type="module"[^>]+src="([^"]+)"/.exec(page)?.[1];
    if (theirs && theirs !== mine) location.reload();
  } catch {
    // Out of reach for now. It asks again later.
  }
}

/** Starts asking. Once is enough. */
export function stayFresh(every = 60_000): void {
  document.addEventListener("visibilitychange", () => void check());
  setInterval(() => void check(), every);
}
