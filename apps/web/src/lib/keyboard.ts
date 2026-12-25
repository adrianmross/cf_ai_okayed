import { useEffect, type RefObject } from "react";

/**
 * Safari from version 26 floats its address bar and the keyboard's own toolbar over the page, just above the keyboard,
 * and doesn't count them in the visual viewport. This is the room they take.
 */
const SAFARI_BARS = 104;

const floatsBars = () => {
  const safari = /Version\/(\d+).*Mobile.*Safari/.exec(navigator.userAgent);
  return !!safari && Number(safari[1]) >= 26 && /iPhone|iPod/.test(navigator.userAgent);
};

/**
 * Keeps a full-height view inside what's left of the screen while a phone's keyboard is up. The keyboard covers the
 * page rather than shrinking it, so without this what's at the bottom ends up behind it.
 */
export function useAboveKeyboard(view: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const seen = window.visualViewport;
    const el = view.current;
    if (!seen || !el) return;
    let frame = 0;
    const fit = () => {
      const typing = el.contains(document.activeElement) && document.activeElement instanceof HTMLTextAreaElement;
      // A page the person has zoomed is left alone, and so is a small change, such as the address bar's.
      const up = typing && seen.scale < 1.05 && innerHeight - seen.height > 120;
      el.toggleAttribute("data-keyboard", up);
      Object.assign(el.style, up ? { position: "fixed", zIndex: "20", left: "0", right: "0", top: `${seen.offsetTop}px`, height: `${seen.height}px`, paddingBottom: floatsBars() ? `${SAFARI_BARS}px` : "" } : { position: "", zIndex: "", left: "", right: "", top: "", height: "", paddingBottom: "" });
    };
    const on = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    };
    seen.addEventListener("resize", on);
    seen.addEventListener("scroll", on);
    el.addEventListener("focusin", on);
    el.addEventListener("focusout", on);
    return () => {
      cancelAnimationFrame(frame);
      seen.removeEventListener("resize", on);
      seen.removeEventListener("scroll", on);
      el.removeEventListener("focusin", on);
      el.removeEventListener("focusout", on);
    };
  }, [view]);
}
