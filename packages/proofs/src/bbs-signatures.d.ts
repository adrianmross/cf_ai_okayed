// The library is plain JavaScript. These are the parts of it used here.
declare module "@digitalbazaar/bbs-signatures" {
  type Suite = "BLS12-381-SHA-256" | "BLS12-381-SHAKE-256";
  export function generateKeyPair(options: { ciphersuite: Suite; seed?: Uint8Array }): Promise<{ secretKey: Uint8Array; publicKey: Uint8Array }>;
  export function secretKeyToPublicKey(options: { secretKey: Uint8Array; ciphersuite: Suite }): Promise<Uint8Array>;
  export function sign(options: { secretKey: Uint8Array; publicKey: Uint8Array; header: Uint8Array; messages: Uint8Array[]; ciphersuite: Suite }): Promise<Uint8Array>;
  export function verifySignature(options: { publicKey: Uint8Array; signature: Uint8Array; header: Uint8Array; messages: Uint8Array[]; ciphersuite: Suite }): Promise<boolean>;
  export function deriveProof(options: { publicKey: Uint8Array; signature: Uint8Array; header: Uint8Array; messages: Uint8Array[]; presentationHeader: Uint8Array; disclosedMessageIndexes: number[]; ciphersuite: Suite }): Promise<Uint8Array>;
  export function verifyProof(options: { publicKey: Uint8Array; proof: Uint8Array; header: Uint8Array; presentationHeader: Uint8Array; disclosedMessages: Uint8Array[]; disclosedMessageIndexes: number[]; ciphersuite: Suite }): Promise<boolean>;
}
