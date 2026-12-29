import { actionMeta } from "@okayed/design/actions";
import { SealCheck, type SealChecked, type Verdict } from "@okayed/design/okayed";
import { Switch } from "@okayed/design/ui/switch";
import { checkFacts, checkProof, newChallenge, type Challenge, type FactsCheck, type ProofCheck } from "@okayed/grant";
import { checkGroup, checkUnlinked, type GroupCheck, type UnlinkedCheck } from "@okayed/proofs";
import { BadgeCheckIcon, Link2Icon, NfcIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { GROUP, ISSUER, PERMISSIONS, UNLINKED_ISSUER } from "./data";
import { checkBehind, RestResult, type CheckedRest } from "./handoff";
import { Line } from "./line";

interface Checked extends SealChecked {
  proof: ProofCheck;
}

/** A seal that shows single facts of a permission and keeps the rest back, from okayed or from one of a group. */
interface CheckedFacts extends SealChecked {
  facts: FactsCheck | GroupCheck | UnlinkedCheck;
}

/** Which of the four a check comes to. A signature by a key this device doesn't know proves nothing, so it's bad. */
function verdictOf(c: ProofCheck): Verdict {
  if (!c.ok) return "bad";
  if (!c.found) return "named";
  if (!c.known) return "bad";
  if (c.now.good) return "good";
  if (c.now.good === false) return "bad";
  return c.kind === "mark" ? "named" : "old";
}

const WHY: Record<string, string> = {
  revoked: "Taken back",
  expired: "Run out",
  used: "Used up",
};

function headline({ verdict, proof }: Checked): string {
  if (verdict === "good") return "Still good";
  if (verdict === "named") return "Named, not proved";
  if (verdict === "old") return "Too old to go by";
  if (!proof.ok) return /challenge/.test(proof.reason) ? "Not an answer to you" : /issuer/.test(proof.reason) ? "Not its issuer's signature" : "Not a seal okayed made";
  if (proof.found && !proof.known) return "Signed by a stranger";
  return proof.found && proof.now.good === false ? (WHY[proof.now.reason] ?? "No longer good") : "Not good";
}

function Result({ checked }: { checked: Checked }) {
  const { verdict, proof } = checked;
  const permission = proof.ok && proof.found ? PERMISSIONS.find((p) => p.grant.id === proof.grant.id) : undefined;
  const meta = proof.ok && proof.found ? actionMeta(proof.grant.act) : undefined;
  return (
    <div>
      <p className={verdict === "good" ? "text-2xl font-semibold tracking-tight text-allow" : verdict === "bad" ? "text-2xl font-semibold tracking-tight text-deny" : "text-2xl font-semibold tracking-tight"}>{headline(checked)}</p>
      {meta && (
        <div className="mt-3 flex items-center gap-3">
          <span data-tone={meta.tone} className="okayed-tile grid size-10 shrink-0 place-items-center rounded-xl text-white">
            <meta.icon className="size-5" strokeWidth={2.2} />
          </span>
          <span>
            <span className="block font-medium">{permission?.title ?? meta.title}</span>
            {permission && <span className="block text-sm text-muted-foreground">{permission.where}</span>}
          </span>
        </div>
      )}
      <ul className="mt-4 space-y-2">
        {proof.ok && proof.found && (
          <>
            <Line mark={proof.known ? "yes" : "no"}>{proof.known ? "Signed by okayed" : "Signed by a key this device doesn't know"}</Line>
            {proof.passkey.ok && <Line mark="yes">Approved with a passkey</Line>}
            {proof.approver.ok && <Line mark="none">Approved in an app this device hasn't met</Line>}
            {proof.kind === "answer" && <Line mark="yes">Signed just now, for you</Line>}
            {proof.now.good ? (
              <Line mark="yes">{proof.now.left} {proof.now.left === 1 ? "use" : "uses"} left</Line>
            ) : proof.now.good === false ? null : proof.kind === "mark" ? (
              <Line mark="none">A mark doesn't say if it's still good</Line>
            ) : (
              <Line mark="no">Signed over a minute ago. It may be a picture.</Line>
            )}
          </>
        )}
        {proof.ok && !proof.found && <Line mark="none">This device doesn't hold that permission</Line>}
        {!proof.ok && /challenge/.test(proof.reason) && <Line mark="no">You asked first, and this is to someone else or no one</Line>}
      </ul>
    </div>
  );
}

function Facts({ checked: { verdict, facts } }: { checked: CheckedFacts }) {
  const meta = facts.ok && typeof facts.shown.act === "string" ? actionMeta(facts.shown.act) : undefined;
  const title = verdict === "good" ? "Still good" : verdict === "old" ? "Too old to go by" : !facts.ok ? (/reader's challenge|reader set none/.test(facts.reason) ? "Not an answer to you" : /group/.test(facts.reason) ? "Not from this group" : "Not what okayed signed") : facts.now.good === false ? (WHY[facts.now.reason] ?? "No longer good") : "Not good";
  return (
    <div>
      <p className={verdict === "good" ? "text-2xl font-semibold tracking-tight text-allow" : verdict === "bad" ? "text-2xl font-semibold tracking-tight text-deny" : "text-2xl font-semibold tracking-tight"}>{title}</p>
      {meta && (
        <div className="mt-3 flex items-center gap-3">
          <span data-tone={meta.tone} className="okayed-tile grid size-10 shrink-0 place-items-center rounded-xl text-white">
            <meta.icon className="size-5" strokeWidth={2.2} />
          </span>
          <span className="font-medium">{meta.title}</span>
        </div>
      )}
      {facts.ok && (
        <ul className="mt-4 space-y-2">
          <Line mark="yes">{"group" in facts ? `Signed by one of ${facts.group} you know` : "Signed by okayed"}</Line>
          {"group" in facts && <Line mark="none">It doesn't say which</Line>}
          {"answered" in facts && <Line mark={facts.answered ? "yes" : "none"}>{facts.answered ? "Made just now, for you" : "Can't be matched with another showing"}</Line>}
          {Array.isArray(facts.shown.res) && <Line mark="none">{facts.shown.res.map((r) => r.replace(/^[a-z]+:/, "").replace(/@.*$/, "")).join(", ")}</Line>}
          {typeof facts.shown.exp === "number" && <Line mark="none">Until {new Date(facts.shown.exp * 1000).toLocaleString("en", { weekday: "long", hour: "numeric", minute: "2-digit" })}</Line>}
          <Line mark="none">{facts.hidden} other details kept back</Line>
          {facts.now.good === undefined && <Line mark="no">Signed over a minute ago. It may be a picture.</Line>}
        </ul>
      )}
      {!facts.ok && /challenge/.test(facts.reason) && (
        <ul className="mt-4 space-y-2">
          <Line mark="no">You asked first, and this is to someone else or no one</Line>
        </ul>
      )}
    </div>
  );
}

/** Any seal's bytes against what this device knows. A reader's challenge has to be answered by the kinds that can. */
export async function checkSeal(bytes: Uint8Array, challenge?: Challenge): Promise<Checked | CheckedFacts | CheckedRest> {
  const now = Math.floor(Date.now() / 1000);
  const asked = challenge ? { challenge } : {};
  if (bytes[0] === 9) return checkBehind(bytes, challenge);
  if (bytes[0] === 8) {
    const facts = await checkUnlinked(bytes, { now, trusted: [await UNLINKED_ISSUER], ...asked });
    return { facts, verdict: verdictOfFacts(facts) };
  }
  if ((bytes[0] === 6 || bytes[0] === 7) && !challenge) {
    const facts = bytes[0] === 6 ? checkFacts(bytes, { now, trusted: [ISSUER] }) : checkGroup(bytes, { now, ring: GROUP });
    return { facts, verdict: verdictOfFacts(facts) };
  }
  const proof = checkProof(bytes, { now, trusted: [ISSUER], held: PERMISSIONS.map((p) => p.event), ...asked });
  return { verdict: verdictOf(proof), proof };
}
const verdictOfFacts = (facts: CheckedFacts["facts"]): Verdict => (!facts.ok || facts.now.good === false ? "bad" : facts.now.good ? "good" : "old");

/** What a check came to, in words. */
export function SealResult({ checked }: { checked: Checked | CheckedFacts | CheckedRest }) {
  return "behind" in checked ? <RestResult checked={checked} /> : "facts" in checked ? <Facts checked={checked} /> : <Result checked={checked} />;
}

export function Check({ onShow, onLink, onTap }: { onShow: () => void; onLink: () => void; onTap: () => void }) {
  const [challenge, setChallenge] = useState<Challenge>();
  const asked = useRef(challenge);
  asked.current = challenge;
  const id = useId();

  const check = async (bytes: Uint8Array) => {
    const checked = await checkSeal(bytes, asked.current);
    // A challenge is good for one answer: the next seal gets a new one.
    if (asked.current) setChallenge(newChallenge());
    return checked;
  };

  return (
    <SealCheck
      className="h-dvh"
      check={check}
      asking={
        <div className="flex flex-col items-center gap-3 bg-linear-to-b from-black/70 to-transparent px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-10 text-white">
          <div className="flex w-full items-center justify-between">
            <button type="button" onClick={onShow} aria-label="Show a seal" className="grid size-10 place-items-center rounded-full bg-white/15 backdrop-blur">
              <BadgeCheckIcon className="size-5" />
            </button>
            <button type="button" onClick={onLink} aria-label="Connect two devices" className="ml-2 grid size-10 place-items-center rounded-full bg-white/15 backdrop-blur">
              <Link2Icon className="size-5" />
            </button>
            <button type="button" onClick={onTap} aria-label="Tap a card" className="mr-auto ml-2 grid size-10 place-items-center rounded-full bg-white/15 backdrop-blur">
              <NfcIcon className="size-5" />
            </button>
            <label htmlFor={id} className="flex items-center gap-2 rounded-full bg-white/15 py-2 pr-2.5 pl-3.5 text-sm backdrop-blur">
              Ask first
              <Switch id={id} checked={!!challenge} onCheckedChange={(on) => setChallenge(on ? newChallenge() : undefined)} />
            </label>
          </div>
          {challenge && (
            <p className="text-center text-sm text-white/80">
              <span className="block font-mono text-3xl tracking-widest text-white">{challenge.code.slice(0, 4)} {challenge.code.slice(4)}</span>
              Type this on the other screen
            </p>
          )}
        </div>
      }
    >
      {(checked) => <SealResult checked={checked} />}
    </SealCheck>
  );
}
