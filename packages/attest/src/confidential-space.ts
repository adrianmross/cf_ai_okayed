import { fromB64, type Attested, type Attester } from "@okayed/grant";

/**
 * Google Confidential Space: a container in a VM whose memory the CPU encrypts, on an image that lets nobody log in,
 * the VM's owner included. Google checks the VM's boot measurements and signs a JWT that says which container is
 * running. okayed puts `attestBinding` in the JWT's nonce, so the JWT is about one issuer's one key.
 *
 * What a good token shows: the code with this image digest, inside such a VM, asked for this key to be vouched for.
 * Whether that code keeps the key to itself is a property of the image, so the reader says which images it trusts.
 * With no list of images anyone could have any program vouch for any key, which is why the list isn't optional.
 */
export const CONFIDENTIAL_SPACE = "gcp-confidential-space";

/** The JWT's audience, so that a token made for another service doesn't pass here. */
export const ATTEST_AUDIENCE = "okayed/v0/attest";

const ISSUER = "https://confidentialcomputing.googleapis.com";
/** `jwks_uri` in the issuer's `/.well-known/openid-configuration`. */
const JWKS = "https://www.googleapis.com/service_accounts/v1/metadata/jwk/signer@confidentialspace-sign.iam.gserviceaccount.com";

export interface SigningKey {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

export interface ConfidentialSpaceOptions {
  /** Digests (`sha256:…`) of the container images whose code the reader trusts with the key. */
  images: readonly string[];
  /** Google's signing keys: a list, or something that fetches them, such as `googleSigningKeys()`. */
  keys: readonly SigningKey[] | (() => Promise<readonly SigningKey[]>);
  /** Accepted hardware. SEV encrypts memory; TDX also protects its integrity. */
  hardware?: readonly string[];
  /** Environment variables the VM's owner may set. Any other fails, as does a changed command. */
  allowEnv?: readonly string[];
  /** Google keeps this on images it still supports. `false` accepts retired ones. */
  supported?: boolean;
}

/** Google's keys, fetched again after `ttl` seconds. They rotate, so don't pin them. */
export function googleSigningKeys({ fetch: get = fetch, ttl = 3600 }: { fetch?: typeof fetch; ttl?: number } = {}): () => Promise<readonly SigningKey[]> {
  let had: { keys: SigningKey[]; until: number } | undefined;
  return async () => {
    if (had && Date.now() < had.until) return had.keys;
    const res = await get(JWKS);
    if (!res.ok) throw new Error(`Google's signing keys: HTTP ${res.status}`);
    const { keys } = (await res.json()) as { keys: SigningKey[] };
    had = { keys, until: Date.now() + ttl * 1000 };
    return keys;
  };
}

interface Claims {
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  nbf?: unknown;
  iat?: unknown;
  eat_nonce?: unknown;
  secboot?: unknown;
  dbgstat?: unknown;
  hwmodel?: unknown;
  swname?: unknown;
  swversion?: unknown;
  submods?: {
    confidential_space?: { support_attributes?: unknown };
    container?: { image_digest?: unknown; env_override?: unknown; cmd_override?: unknown };
    gce?: { project_id?: unknown };
  };
}

const text = new TextDecoder("utf-8", { fatal: true });
const json = <T>(part: string): T => JSON.parse(text.decode(fromB64(part))) as T;
const LEEWAY = 60;

const no = (why: string): never => {
  throw new Error(why);
};

/**
 * An `Attester` for `openKeys`. It throws with the reason when a token doesn't check, and `openKeys` turns that into
 * a failed record. Tokens last an hour, so an issuer publishes its key record again before then.
 */
export function confidentialSpace({ images, keys, hardware = ["GCP_AMD_SEV", "GCP_INTEL_TDX"], allowEnv = [], supported = true }: ConfidentialSpaceOptions): Attester {
  if (!images.length || !images.every((i) => /^sha256:[0-9a-f]{64}$/.test(i))) throw new Error("name the trusted images by digest, sha256:…");
  return async (evidence, now): Promise<Attested> => {
    const parts = text.decode(evidence).split(".");
    if (parts.length !== 3) no("not a JWT");
    const [head, body, sig] = parts as [string, string, string];
    const { alg, kid } = json<{ alg?: unknown; kid?: unknown }>(head);
    // The algorithm is fixed here and never taken from the token.
    if (alg !== "RS256") no("not signed with RS256");
    const jwk = (typeof keys === "function" ? await keys() : keys).find((k) => k.kid === kid && k.kty === "RSA") ?? no("signed with a key Google doesn't list");
    const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    if (!(await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, fromB64(sig) as BufferSource, new TextEncoder().encode(`${head}.${body}`)))) no("the signature is wrong");

    const c = json<Claims>(body);
    if (c.iss !== ISSUER) no("not from Google's attestation service");
    if (c.aud !== ATTEST_AUDIENCE) no("made for another audience");
    if (typeof c.exp !== "number" || now > c.exp + LEEWAY) no("expired");
    if (typeof c.nbf !== "number" || now < c.nbf - LEEWAY) no("not valid yet");

    if (c.swname !== "CONFIDENTIAL_SPACE") no("not Confidential Space");
    if (c.dbgstat !== "disabled-since-boot") no("a debug image, which its owner can log in to");
    if (c.secboot !== true) no("booted without secure boot");
    if (typeof c.hwmodel !== "string" || !hardware.includes(c.hwmodel)) no(`hardware not accepted: ${String(c.hwmodel)}`);
    const support = c.submods?.confidential_space?.support_attributes;
    if (supported && !(Array.isArray(support) && support.includes("STABLE"))) no("an image Google no longer supports");

    const box = c.submods?.container;
    if (typeof box?.image_digest !== "string" || !images.includes(box.image_digest)) no("not a trusted container image");
    const env = Object.keys((box?.env_override as object | null | undefined) ?? {});
    const extra = env.filter((name) => !allowEnv.includes(name));
    if (extra.length) no(`the VM's owner set ${extra.join(", ")}`);
    if (((box?.cmd_override as unknown[] | null | undefined) ?? []).length) no("the VM's owner changed the command");

    // One nonce comes as a string; more come as a list. A token is for one key.
    const nonce = Array.isArray(c.eat_nonce) && c.eat_nonce.length === 1 ? (c.eat_nonce[0] as unknown) : c.eat_nonce;
    if (typeof nonce !== "string") no("it doesn't carry exactly one nonce");
    const project = c.submods?.gce?.project_id;
    return {
      bound: fromB64(nonce as string),
      measured: {
        image: box!.image_digest as string,
        hardware: c.hwmodel as string,
        ...(Array.isArray(c.swversion) && { os: c.swversion.join(",") }),
        ...(typeof project === "string" && { project }),
        ...(env.length && { env: env.sort().join(",") }),
      },
    };
  };
}
