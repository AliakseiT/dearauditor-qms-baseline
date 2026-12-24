import { sha256Hex } from "./evidence.ts";
import { repositoryKey, type PinStore } from "./pin-store.ts";

/**
 * One-time setup codes for strict mode.
 *
 * In strict mode an open GitHub session is not enough to add a passkey. The
 * signer also needs a code, which comes from a second person who checked their
 * identity, or from the signer's own passkey on another device. So a
 * signer's open GitHub session is of no use to anyone but an issuer
 * (21 CFR 11.200(a)(3)).
 */

const TTL_SECONDS = 72 * 60 * 60;
// Without 0, 1, I, L, O, and U, which are easy to mix up.
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH = 8;
// A shorter first code could be guessed from its hash, which is in the trust file.
const MIN_FIRST_CODE_LENGTH = 24;

/** How a passkey came to belong to a signer. Part of every signature made with it. */
export interface Enrolment {
  method: "setup_code" | "own_passkey" | "first_setup_code";
  issued_by: string;
  issued_by_id: number;
  issued_at: string;
  code_id: string;
}

interface CodeRecord {
  code_hash: string;
  expires_at_epoch: number;
  enrolment: Enrolment;
}

export class SetupCodes {
  readonly #store: PinStore;
  readonly #pepper: string;
  readonly #repository: string;

  constructor(store: PinStore, pepper: string, repository: string) {
    this.#store = store;
    this.#pepper = pepper;
    this.#repository = repositoryKey(repository);
  }

  /**
   * Creates the code for a signer. An earlier unused code stops working.
   * `requestId` is the nonce of the issuer's confirmation, which counts once.
   */
  async issue(targetId: number, issuer: { login: string; id: number }, requestId: string): Promise<string> {
    const requestKey = `setup-code-request:v1:${requestId}`;
    if (await this.#store.get(requestKey)) throw new Error("This setup code was already shown. Create a new one.");
    await this.#store.put(requestKey, "used", { expirationTtl: 60 * 60 });
    const code = randomCode();
    const codeHash = await this.#hash(targetId, code);
    const now = Math.floor(Date.now() / 1000);
    const record: CodeRecord = {
      code_hash: codeHash,
      expires_at_epoch: now + TTL_SECONDS,
      enrolment: {
        method: issuer.id === targetId ? "own_passkey" : "setup_code",
        issued_by: issuer.login,
        issued_by_id: issuer.id,
        issued_at: new Date(now * 1000).toISOString(),
        code_id: codeHash.slice(0, 16),
      },
    };
    await this.#store.put(this.#key(targetId), JSON.stringify(record), { expirationTtl: TTL_SECONDS });
    return `${code.slice(0, 4)}-${code.slice(4)}`;
  }

  /**
   * Checks a code without using it up. `firstCodeHash` is the SHA-256 of the
   * code that the trust file lists for the first person who can issue codes.
   */
  async check(target: { login: string; id: number }, entry: string, firstCodeHash: string | undefined): Promise<Enrolment | null> {
    const typed = entry.trim();
    if (firstCodeHash && typed.length >= MIN_FIRST_CODE_LENGTH && (await sha256Hex(typed)) === firstCodeHash.toLowerCase()) {
      const enrolment: Enrolment = {
        method: "first_setup_code", issued_by: target.login, issued_by_id: target.id,
        issued_at: new Date().toISOString(), code_id: firstCodeHash.toLowerCase().slice(0, 16),
      };
      return (await this.#isFirstCodeUsed(enrolment)) ? null : enrolment;
    }
    const record = await this.#read(target.id);
    const code = typed.toUpperCase().replace(/[\s-]/g, "");
    return record && record.code_hash === (await this.#hash(target.id, code)) ? record.enrolment : null;
  }

  /** Uses up a checked code. Fails if it was used in the meantime. */
  async use(targetId: number, enrolment: Enrolment): Promise<void> {
    if (enrolment.method === "first_setup_code") {
      if (await this.#isFirstCodeUsed(enrolment)) throw new Error("this setup code was already used");
      await this.#store.put(this.#firstCodeKey(enrolment), new Date().toISOString());
      return;
    }
    const record = await this.#read(targetId);
    if (record?.enrolment.code_id !== enrolment.code_id) throw new Error("this setup code was already used");
    await this.#store.delete(this.#key(targetId));
  }

  async #read(targetId: number): Promise<CodeRecord | null> {
    const raw = await this.#store.get(this.#key(targetId));
    const record = raw ? (JSON.parse(raw) as CodeRecord) : null;
    return record && record.expires_at_epoch > Date.now() / 1000 ? record : null;
  }

  async #isFirstCodeUsed(enrolment: Enrolment): Promise<boolean> {
    return Boolean(await this.#store.get(this.#firstCodeKey(enrolment)));
  }

  #key(targetId: number): string {
    return `setup-code:v1:${this.#repository}:gh:${targetId}`;
  }

  #firstCodeKey(enrolment: Enrolment): string {
    return `setup-code-used:v1:${this.#repository}:${enrolment.code_id}`;
  }

  async #hash(targetId: number, code: string): Promise<string> {
    return sha256Hex(`${this.#pepper}:${this.#repository}:${targetId}:${code}`);
  }
}

function randomCode(): string {
  let code = "";
  while (code.length < CODE_LENGTH) {
    // Drops the values that would make some letters more likely than others.
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte < 256 - (256 % ALPHABET.length)) code += ALPHABET[byte % ALPHABET.length];
  }
  return code;
}
