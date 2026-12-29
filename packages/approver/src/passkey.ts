import { fromB64, toB64, type KeyHolder } from "@okayed/grant";
import { assertionChallenge, packAssertion } from "@okayed/grant/webauthn";
import { ApproverError } from "./client.ts";
import type { SecondKey } from "./protocol.ts";

/**
 * A passkey as an app's second key, for an app that runs in a browser. The phone asks for a face, a fingerprint or
 * its passcode before every signature, and signs that it did.
 *
 * Whether the key stays on that phone depends on the phone. Chrome on Android makes one that can't leave, and says so
 * in a statement okayed can check. An iPhone makes a passkey that iCloud Keychain copies to the person's other
 * devices, and says nothing about where it is.
 */
export interface Passkey {
  /** The credential's id, base64url. */
  id: string;
  /** Its public key, as `also` signatures and pairing write it. */
  key: string;
}

/** Whether this browser can ask for a face, a fingerprint or a passcode itself. */
export async function canUsePasskey(): Promise<boolean> {
  try {
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

const b64 = (b: ArrayBuffer) => toB64(new Uint8Array(b));

/** WebAuthn's own errors say little. The one people meet is closing the prompt. */
async function ask<T>(prompt: Promise<Credential | null>): Promise<T> {
  try {
    const got = await prompt;
    if (got) return got as T;
  } catch (e) {
    if ((e as Error).name !== "NotAllowedError") throw new ApproverError(0, `This device couldn't use a passkey: ${(e as Error).message}`);
  }
  throw new ApproverError(0, "The face or fingerprint check was closed, so nothing was signed.");
}

/** Makes the passkey, over the pairing's `pairChallenge`. `second` goes to okayed when joining; keep `passkey`. */
export async function createPasskey(challenge: Uint8Array<ArrayBuffer>, name: string): Promise<{ passkey: Passkey; second: SecondKey }> {
  const made = await ask<PublicKeyCredential>(
    navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: "Approver" },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name, displayName: name },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        // "discouraged" is what makes Android keep the key on the phone. It would sync a discoverable one.
        authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "discouraged", userVerification: "required" },
        attestation: "direct",
      },
    }),
  );
  const r = made.response as AuthenticatorAttestationResponse;
  // The end of the SPKI is the point: 0x04, x, y. Compressed, that's x after y's parity.
  const spki = new Uint8Array(r.getPublicKey() ?? new ArrayBuffer(0));
  if (r.getPublicKeyAlgorithm() !== -7 || spki.length < 65) throw new ApproverError(0, "This device made a kind of key okayed can't use.");
  const point = spki.subarray(-65);
  const key = toB64(new Uint8Array([2 + (point[64]! & 1), ...point.subarray(1, 33)]));
  const evidence = toB64(new TextEncoder().encode(JSON.stringify({ id: b64(made.rawId), attestationObject: b64(r.attestationObject), clientDataJSON: b64(r.clientDataJSON) })));
  return { passkey: { id: b64(made.rawId), key }, second: { alg: "webauthn-p256", key, attest: { format: "webauthn", evidence } } };
}

/** The passkey as something that signs. Each signature asks the person. */
export function passkeyHolder(p: Passkey): KeyHolder {
  return {
    alg: "webauthn-p256",
    key: fromB64(p.key),
    async sign(message) {
      const got = await ask<PublicKeyCredential>(
        navigator.credentials.get({
          publicKey: { challenge: assertionChallenge(message), allowCredentials: [{ type: "public-key", id: new Uint8Array(fromB64(p.id)) }], userVerification: "required" },
        }),
      );
      const r = got.response as AuthenticatorAssertionResponse;
      return packAssertion({ authenticatorData: b64(r.authenticatorData), clientDataJSON: b64(r.clientDataJSON), signature: b64(r.signature) });
    },
  };
}
