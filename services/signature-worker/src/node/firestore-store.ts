import type { PinStore } from "../pin-store.ts";

const TOKEN_URL = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token";
const TIMEOUT_MS = 10_000;

interface FirestoreDocument {
  fields?: {
    value?: { stringValue?: string };
    expires_at?: { timestampValue?: string };
  };
}

/**
 * Firestore Native driver over the REST API, authenticated as the Cloud Run
 * service account. One document per key: `value` holds the record JSON and
 * `expires_at` is a timestamp that the collection's TTL policy deletes on.
 * TTL deletion can lag by a day, so expired documents are also hidden on read.
 */
export class FirestoreStore implements PinStore {
  readonly #collectionUrl: string;
  readonly #emulated: boolean;
  #token = { value: "", expiresAt: 0 };

  constructor(options: { projectId: string; databaseId?: string; collection: string; emulatorHost?: string }) {
    const { projectId, databaseId = "(default)", collection, emulatorHost } = options;
    const origin = emulatorHost ? `http://${emulatorHost}` : "https://firestore.googleapis.com";
    this.#emulated = Boolean(emulatorHost);
    this.#collectionUrl = `${origin}/v1/projects/${projectId}/databases/${databaseId}/documents/${collection}`;
  }

  async get(key: string): Promise<string | null> {
    const response = await this.#request("GET", key);
    if (response.status === 404) return null;
    const { fields } = (await response.json()) as FirestoreDocument;
    const expiresAt = fields?.expires_at?.timestampValue;
    if (expiresAt && Date.parse(expiresAt) <= Date.now()) return null;
    return fields?.value?.stringValue ?? null;
  }

  async put(key: string, value: string, options: { expirationTtl?: number } = {}): Promise<void> {
    const ttl = options.expirationTtl;
    // PATCH without an update mask creates the document or replaces all of it.
    await this.#request("PATCH", key, {
      fields: {
        value: { stringValue: value },
        ...(ttl && { expires_at: { timestampValue: new Date(Date.now() + ttl * 1000).toISOString() } }),
      },
    });
  }

  async delete(key: string): Promise<void> {
    await this.#request("DELETE", key);
  }

  async #request(method: string, key: string, body?: object): Promise<Response> {
    const response = await fetch(`${this.#collectionUrl}/${encodeURIComponent(key)}`, {
      method,
      headers: { authorization: `Bearer ${await this.#accessToken()}`, "content-type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok && !(method === "GET" && response.status === 404)) {
      throw new Error(`Credential store ${method} failed (${response.status}).`);
    }
    return response;
  }

  async #accessToken(): Promise<string> {
    // The emulator accepts this fixed token as an administrator.
    if (this.#emulated) return "owner";
    if (this.#token.expiresAt <= Date.now()) {
      const response = await fetch(TOKEN_URL, {
        headers: { "metadata-flavor": "Google" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`Credential store sign-in failed (${response.status}).`);
      const token = (await response.json()) as { access_token: string; expires_in: number };
      this.#token = { value: token.access_token, expiresAt: Date.now() + (token.expires_in - 60) * 1000 };
    }
    return this.#token.value;
  }
}
