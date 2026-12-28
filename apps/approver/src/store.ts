import { bytesToHex, hexToBytes, publicKeyOf } from "@okayed/grant";
import { Approver } from "@okayed/approver";
import { passkeyHolder, type Passkey } from "@okayed/approver/passkey";

/**
 * The okayeds this app is paired with. Each gets its own key, so no two of them can tell it's the same app.
 *
 * This sample keeps those keys in the browser's storage, where anyone holding the unlocked device can use them. With a
 * passkey beside it, that isn't enough to allow anything: okayed wants the passkey's signature too, and the phone asks
 * for a face or a fingerprint before it gives one.
 */
export interface Pairing {
  address: string;
  key: string;
  passkey?: Passkey;
}

const PAIRINGS = "approver:pairings";
const NEXT_KEY = "approver:next-key";

export function loadPairings(): Pairing[] {
  try {
    const all: unknown = JSON.parse(localStorage.getItem(PAIRINGS) ?? "[]");
    return Array.isArray(all) ? all : [];
  } catch {
    return [];
  }
}

export function savePairings(all: Pairing[]): void {
  localStorage.setItem(PAIRINGS, JSON.stringify(all));
}

/** The key for the next pairing. It's kept, so the one pasted into okayed still works after a reload. */
export function nextKey(): string {
  const saved = localStorage.getItem(NEXT_KEY);
  if (saved && /^[0-9a-f]{64}$/.test(saved)) return saved;
  const key = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  localStorage.setItem(NEXT_KEY, key);
  return key;
}

export function replaceNextKey(): string {
  localStorage.removeItem(NEXT_KEY);
  return nextKey();
}

export const publicKey = (key: string) => publicKeyOf(hexToBytes(key));
export const approverFor = (p: Pairing) => new Approver({ address: p.address, key: hexToBytes(p.key), ...(p.passkey ? { also: [passkeyHolder(p.passkey)] } : {}) });
