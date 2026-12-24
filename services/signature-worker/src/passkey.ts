import { repositoryKey, type PinStore } from "./pin-store.ts";
import type { Enrolment } from "./setup-codes.ts";
import {
  ES256,
  RS256,
  sha256,
  toBase64Url,
  verifyAssertion,
  verifyRegistration,
  type AssertionResponse,
  type RegistrationResponse,
  type RelyingParty,
} from "./webauthn.ts";

// Re-enrolment interval, which plays the role of PIN aging.
export const PASSKEY_TTL_SECONDS = 365 * 24 * 60 * 60;
const RENEWAL_SECONDS = 30 * 24 * 60 * 60;
const MAX_PASSKEYS = 5;
const PROMPT_TIMEOUT_MS = 60_000;

export interface PasskeyUser {
  id: number;
  login: string;
}

interface StoredPasskey {
  id: string;
  algorithm: number;
  public_key: string;
  counter: number;
  transports: string[];
  created_at_epoch: number;
  expires_at_epoch: number;
  enrolment?: Enrolment;
}

interface PasskeyRecord {
  version: "1";
  github_user_id: number;
  github_login: string;
  credentials: StoredPasskey[];
}

/** What a verified passkey assertion proves. Goes into the attestation as is. */
export interface PasskeyEvidence {
  user_verified: true;
  credential_id_sha256: string;
  credential_device_type: "singleDevice" | "multiDevice";
  credential_backed_up: boolean;
  credential_enrolled_at: string;
  /** Who let the signer add this passkey. Only in strict mode. */
  enrolment?: Enrolment;
  rp_id: string;
  /** Lets anyone check the device's signature later. tools/verify_signed_attestation.mjs does. */
  assertion: {
    statement: string;
    client_data_json: string;
    authenticator_data: string;
    signature: string;
    public_key: string;
    algorithm: number;
  };
}

/**
 * Passkeys of GitHub users, bound to the public origin of the service.
 *
 * Challenges are stateless. To sign, the device signs the hash of a statement
 * with the signer, record hash, meaning, role, and a nonce, so an assertion is
 * only valid for that signature. To enrol, the challenge is a hash of the
 * session token.
 *
 * In strict mode, passkeys belong to one repository and are kept apart from the
 * others, so one that was added without a setup code never counts there.
 *
 * User verification proves that the device checked its owner. The device does
 * not say whether it used a face, a finger, or the device passcode.
 */
export class PasskeyService {
  readonly #store: PinStore;
  readonly #rp: RelyingParty;
  readonly #strictRepository: string;

  constructor(store: PinStore, publicBaseUrl: string, strictRepository = "") {
    const url = new URL(publicBaseUrl);
    this.#store = store;
    this.#strictRepository = strictRepository.toLowerCase();
    this.#rp = { origin: url.origin, id: url.hostname };
  }

  async count(user: PasskeyUser): Promise<number> {
    return (await this.#load(user)).length;
  }

  /** The day the last passkey ends, if that is within the renewal period. */
  async endsSoon(user: PasskeyUser): Promise<string> {
    const last = Math.max(0, ...(await this.#load(user)).map((c) => c.expires_at_epoch));
    return last > 0 && last < nowEpoch() + RENEWAL_SECONDS ? new Date(last * 1000).toISOString().slice(0, 10) : "";
  }

  /** Options for navigator.credentials.get(), with binary values as base64url. */
  async signingOptions(user: PasskeyUser, statement: string): Promise<object> {
    return {
      rpId: this.#rp.id,
      challenge: toBase64Url(await hashText(statement)),
      allowCredentials: descriptors(await this.#load(user)),
      userVerification: "required",
      timeout: PROMPT_TIMEOUT_MS,
    };
  }

  async verifySigning(user: PasskeyUser, statement: string, assertionJson: string): Promise<PasskeyEvidence> {
    try {
      const response = parseResponse<AssertionResponse>(assertionJson);
      const credentials = await this.#load(user);
      const credential = credentials.find((c) => c.id === response.id);
      if (!credential) throw new Error("this passkey is not registered for the signer");
      const state = await verifyAssertion(response, await hashText(statement), this.#rp, {
        id: credential.id,
        algorithm: credential.algorithm,
        publicKey: credential.public_key,
        counter: credential.counter,
      });

      // Synced passkeys always report 0, so most signatures need no write.
      if (state.counter !== credential.counter) {
        credential.counter = state.counter;
        await this.#save(user, credentials);
      }
      return {
        user_verified: true,
        credential_id_sha256: toHex(await hashText(credential.id)),
        credential_device_type: state.multiDevice ? "multiDevice" : "singleDevice",
        credential_backed_up: state.backedUp,
        credential_enrolled_at: new Date(credential.created_at_epoch * 1000).toISOString(),
        ...(credential.enrolment && { enrolment: credential.enrolment }),
        rp_id: this.#rp.id,
        assertion: {
          statement,
          client_data_json: response.clientDataJSON,
          authenticator_data: response.authenticatorData,
          signature: response.signature,
          public_key: credential.public_key,
          algorithm: credential.algorithm,
        },
      };
    } catch (error) {
      throw new Error(`Passkey verification failed: ${message(error)}.`);
    }
  }

  /** Options for navigator.credentials.create(), with binary values as base64url. */
  async enrolmentOptions(user: PasskeyUser, fullName: string, sessionToken: string): Promise<object> {
    // A device keeps one passkey per user ID, so each strict repository has its own.
    const userId = new TextEncoder().encode(`gh:${user.id}`);
    const strictRepository = this.#strictRepository;
    return {
      rp: { id: this.#rp.id, name: "QMS Signature" },
      user: {
        id: toBase64Url(strictRepository ? await hashText(`gh:${user.id}:${strictRepository}`) : userId),
        name: strictRepository ? `${user.login} (${strictRepository})` : user.login,
        displayName: fullName,
      },
      challenge: toBase64Url(await enrolmentChallenge(sessionToken)),
      pubKeyCredParams: [ES256, RS256].map((alg) => ({ type: "public-key", alg })),
      // A passkey that ends soon can be replaced on the same device.
      excludeCredentials: descriptors((await this.#load(user)).filter((c) => c.expires_at_epoch > nowEpoch() + RENEWAL_SECONDS)),
      // The device's own face, fingerprint, or passcode check, not a USB key.
      authenticatorSelection: {
        authenticatorAttachment: "platform",
        residentKey: "preferred",
        userVerification: "required",
      },
      hints: ["client-device"],
      attestation: "none",
      timeout: PROMPT_TIMEOUT_MS,
    };
  }

  /** `useCode` runs once the passkey is verified and before it is stored. */
  async enrol(
    user: PasskeyUser,
    sessionToken: string,
    attestationJson: string,
    enrolment?: Enrolment,
    useCode: () => Promise<void> = async () => {}
  ): Promise<void> {
    if (this.#strictRepository && !enrolment) throw new Error("Passkey setup failed: a setup code is needed.");
    try {
      const credentials = await this.#load(user);
      if (credentials.length >= MAX_PASSKEYS) throw new Error(`the limit of ${MAX_PASSKEYS} passkeys is reached`);
      const response = parseResponse<RegistrationResponse>(attestationJson);
      const created = await verifyRegistration(response, await enrolmentChallenge(sessionToken), this.#rp);
      const createdAt = nowEpoch();
      await useCode();
      await this.#save(user, [
        ...credentials.filter((c) => c.id !== response.id),
        {
          id: response.id,
          algorithm: created.algorithm,
          public_key: created.publicKey,
          counter: created.counter,
          transports: response.transports.map(String),
          created_at_epoch: createdAt,
          expires_at_epoch: createdAt + PASSKEY_TTL_SECONDS,
          ...(enrolment && { enrolment }),
        },
      ]);
    } catch (error) {
      throw new Error(`Passkey setup failed: ${message(error)}.`);
    }
  }

  async removeAll(user: PasskeyUser): Promise<void> {
    await this.#store.delete(this.#key(user));
  }

  /** Unexpired passkeys. A record for another login (a renamed account) does not count, as for PINs. */
  async #load(user: PasskeyUser): Promise<StoredPasskey[]> {
    if (!Number.isInteger(user.id) || user.id < 1) {
      throw new Error("Unable to resolve GitHub user ID for passkey lookup.");
    }
    const raw = await this.#store.get(this.#key(user));
    if (!raw) return [];
    const record = JSON.parse(raw) as PasskeyRecord;
    if (
      record.version !== "1" ||
      record.github_user_id !== user.id ||
      record.github_login.toLowerCase() !== user.login.toLowerCase()
    ) {
      return [];
    }
    return record.credentials.filter((c) => c.expires_at_epoch > nowEpoch());
  }

  async #save(user: PasskeyUser, credentials: StoredPasskey[]): Promise<void> {
    const record: PasskeyRecord = { version: "1", github_user_id: user.id, github_login: user.login, credentials };
    const lastExpiry = Math.max(...credentials.map((c) => c.expires_at_epoch));
    await this.#store.put(this.#key(user), JSON.stringify(record), {
      // Cloudflare KV rejects a TTL below 60 seconds.
      expirationTtl: Math.max(60, lastExpiry - nowEpoch()),
    });
  }

  #key(user: PasskeyUser): string {
    return this.#strictRepository ? `passkey:strict:v1:${repositoryKey(this.#strictRepository)}:gh:${user.id}` : `passkey:v1:gh:${user.id}`;
  }
}

async function hashText(text: string): Promise<Uint8Array<ArrayBuffer>> {
  return sha256(new TextEncoder().encode(text));
}

async function enrolmentChallenge(sessionToken: string): Promise<Uint8Array<ArrayBuffer>> {
  return hashText(`qms-passkey-enrol:v1:${sessionToken}`);
}

function descriptors(credentials: StoredPasskey[]): object[] {
  return credentials.map(({ id, transports }) => ({ type: "public-key", id, transports }));
}

/** The page sends a flat JSON object. Field contents are checked where they are used. */
function parseResponse<T extends { id: string }>(json: string): T {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    parsed = null;
  }
  if (!parsed || typeof parsed !== "object") throw new Error("the browser sent no passkey response");
  return parsed as T;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function nowEpoch(): number {
  return Math.floor(Date.now() / 1000);
}

function message(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\.$/, "");
}
