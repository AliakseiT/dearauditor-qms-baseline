import { fromBase64Url, sha256, toBase64Url } from "./webauthn.ts";

/**
 * Signatures of the service on its attestations, as compact JWS (ES256).
 *
 * GitHub shows that the QMS app posted a comment, but every workflow that holds
 * the app's key can post as the app. Only this service holds the signing key.
 * .github/scripts/signature-evidence.js is the other side of this format.
 */

type Bytes = Uint8Array<ArrayBuffer>;

const ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGNATURE = { name: "ECDSA", hash: "SHA-256" } as const;
export const ATTESTATION_TYPE = "qms-attestation+jws";

const encode = (text: string): Bytes => new TextEncoder().encode(text);
const base64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes));

export interface PublicSigningKey {
  /** SHA-256 of the public key (SubjectPublicKeyInfo), base64url. */
  kid: string;
  public_key_pem: string;
}

/** An entry of `signing_keys` in matrices/signature_trust.json. */
export interface TrustedSigningKey extends PublicSigningKey {
  valid_from: string;
  valid_until?: string;
}

// The Workers and Node type libraries name this type differently.
type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>;

export class SigningKey implements PublicSigningKey {
  readonly kid: string;
  readonly public_key_pem: string;
  readonly #privateKey: Key;

  private constructor(privateKey: Key, kid: string, publicKeyPem: string) {
    this.#privateKey = privateKey;
    this.kid = kid;
    this.public_key_pem = publicKeyPem;
  }

  /** Reads a P-256 key in PKCS#8 PEM format. Env files may hold it in one line with "\n". */
  static async fromPem(pem: string): Promise<SigningKey> {
    try {
      const pkcs8 = readPem(pem.replace(/\\n/g, "\n"), "PRIVATE KEY");
      const privateKey = await crypto.subtle.importKey("pkcs8", pkcs8, ALGORITHM, true, ["sign"]);
      const { kty, crv, x, y } = (await crypto.subtle.exportKey("jwk", privateKey)) as { kty: string; crv: string; x: string; y: string };
      const publicKey = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, ALGORITHM, true, ["verify"]);
      const spki = new Uint8Array((await crypto.subtle.exportKey("spki", publicKey)) as ArrayBuffer);
      const lines = base64(spki).match(/.{1,64}/g)!.join("\n");
      return new SigningKey(privateKey, await keyId(spki), `-----BEGIN PUBLIC KEY-----\n${lines}\n-----END PUBLIC KEY-----\n`);
    } catch {
      // The cause could quote the key, so it is left out.
      throw new Error("ATTESTATION_SIGNING_KEY is not a P-256 private key in PKCS#8 PEM format.");
    }
  }

  async sign(payload: string): Promise<string> {
    const header = JSON.stringify({ alg: "ES256", typ: ATTESTATION_TYPE, kid: this.kid });
    const input = `${toBase64Url(encode(header))}.${toBase64Url(encode(payload))}`;
    const signature = await crypto.subtle.sign(SIGNATURE, this.#privateKey, encode(input));
    return `${input}.${toBase64Url(new Uint8Array(signature))}`;
  }
}

interface VerificationKey {
  kid: string;
  key: Key;
  from: number;
  until: number;
}

/** The signing keys that a repository trusts. */
export class TrustedKeys {
  readonly #keys: VerificationKey[];

  private constructor(keys: VerificationKey[]) {
    this.#keys = keys;
  }

  /** A malformed entry is an error: skipping it would silently turn the check off. */
  static async read(entries: TrustedSigningKey[] = []): Promise<TrustedKeys> {
    return new TrustedKeys(await Promise.all(entries.map(async (entry, index) => {
      try {
        const spki = readPem(entry.public_key_pem, "PUBLIC KEY");
        const from = Date.parse(entry.valid_from);
        const until = entry.valid_until ? Date.parse(entry.valid_until) : Infinity;
        if ((await keyId(spki)) !== entry.kid || !(from < until)) throw new Error();
        return { kid: entry.kid, key: await crypto.subtle.importKey("spki", spki, ALGORITHM, false, ["verify"]), from, until };
      } catch {
        throw new Error(`matrices/signature_trust.json: signing key ${index + 1} is not valid.`);
      }
    })));
  }

  /** From the first key on, every attestation needs a signature. */
  isRequiredAt(time: number): boolean {
    return !this.#keys.every((key) => time < key.from);
  }

  isTrustedAt(kid: string, time: number): boolean {
    return Boolean(this.#find(kid, time));
  }

  /** The signed text, or null. Only the algorithm and type that this service uses are accepted. */
  async verify(jws: string, time: number): Promise<string | null> {
    try {
      const [header, payload, signature, ...rest] = jws.split(".");
      const { alg, typ, kid } = JSON.parse(new TextDecoder().decode(fromBase64Url(header)));
      const trusted = this.#find(kid, time);
      if (rest.length > 0 || alg !== "ES256" || typ !== ATTESTATION_TYPE || !trusted) return null;
      const valid = await crypto.subtle.verify(SIGNATURE, trusted.key, fromBase64Url(signature), encode(`${header}.${payload}`));
      return valid ? new TextDecoder().decode(fromBase64Url(payload)) : null;
    } catch {
      return null;
    }
  }

  #find(kid: string, time: number): VerificationKey | undefined {
    return this.#keys.find((key) => key.kid === kid && key.from <= time && time < key.until);
  }
}

async function keyId(spki: Bytes): Promise<string> {
  return toBase64Url(await sha256(spki));
}

function readPem(pem: string, label: string): Bytes {
  const match = pem.match(new RegExp(`-----BEGIN ${label}-----([\\sA-Za-z0-9+/=]+)-----END ${label}-----`));
  if (!match) throw new Error(`no ${label}`);
  return Uint8Array.from(atob(match[1].replace(/\s+/g, "")), (c) => c.charCodeAt(0));
}
