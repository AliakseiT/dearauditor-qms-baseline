import type { PinStore } from "../pin-store.ts";

const API_VERSION = "2018-12-31";
const TIMEOUT_MS = 10_000;

interface CosmosDocument {
  id: string;
  value: string;
  expires_at?: number;
  ttl?: number;
}

/**
 * Azure Cosmos DB (NoSQL) driver over the REST API, authenticated with the
 * managed identity that Container Apps provides. One document per key, with the
 * key as document id and partition key. Cosmos deletes on `ttl`; `expires_at`
 * (epoch seconds) hides an expired document until then.
 */
export class CosmosStore implements PinStore {
  readonly #endpoint: string;
  readonly #documentsUrl: string;
  #token = { value: "", expiresAt: 0 };

  constructor(options: { endpoint: string; database: string; container: string }) {
    this.#endpoint = new URL(options.endpoint).origin;
    this.#documentsUrl = `${this.#endpoint}/dbs/${options.database}/colls/${options.container}/docs`;
  }

  async get(key: string): Promise<string | null> {
    const response = await this.#request("GET", key);
    if (response.status === 404) return null;
    const document = (await response.json()) as CosmosDocument;
    if (document.expires_at && document.expires_at * 1000 <= Date.now()) return null;
    return document.value;
  }

  async put(key: string, value: string, options: { expirationTtl?: number } = {}): Promise<void> {
    const ttl = options.expirationTtl;
    // Cosmos rejects a ttl of 0 and reads -1 as "never expires".
    await this.#request("POST", key, {
      id: key,
      value,
      ...(ttl && { expires_at: Math.floor(Date.now() / 1000) + ttl, ttl: Math.max(1, ttl) }),
    });
  }

  async delete(key: string): Promise<void> {
    await this.#request("DELETE", key);
  }

  async #request(method: "GET" | "POST" | "DELETE", key: string, document?: CosmosDocument): Promise<Response> {
    const url = document ? this.#documentsUrl : `${this.#documentsUrl}/${encodeURIComponent(key)}`;
    const response = await fetch(url, {
      method,
      headers: {
        authorization: encodeURIComponent(`type=aad&ver=1.0&sig=${await this.#accessToken()}`),
        "content-type": "application/json",
        "x-ms-date": new Date().toUTCString(),
        "x-ms-version": API_VERSION,
        "x-ms-documentdb-partitionkey": JSON.stringify([key]),
        ...(document && { "x-ms-documentdb-is-upsert": "true" }),
      },
      body: document && JSON.stringify(document),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok && !(method !== "POST" && response.status === 404)) {
      throw new Error(`Credential store ${method} failed (${response.status}).`);
    }
    return response;
  }

  async #accessToken(): Promise<string> {
    if (this.#token.expiresAt <= Date.now()) {
      const { IDENTITY_ENDPOINT, IDENTITY_HEADER, AZURE_CLIENT_ID } = process.env;
      if (!IDENTITY_ENDPOINT || !IDENTITY_HEADER) throw new Error("No managed identity is available.");
      const url = new URL(IDENTITY_ENDPOINT);
      url.searchParams.set("api-version", "2019-08-01");
      url.searchParams.set("resource", this.#endpoint.replace(/:\d+$/, ""));
      if (AZURE_CLIENT_ID) url.searchParams.set("client_id", AZURE_CLIENT_ID);
      const response = await fetch(url, {
        headers: { "x-identity-header": IDENTITY_HEADER },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) throw new Error(`Credential store sign-in failed (${response.status}).`);
      const token = (await response.json()) as { access_token: string; expires_on: string };
      this.#token = { value: token.access_token, expiresAt: (Number(token.expires_on) - 60) * 1000 };
    }
    return this.#token.value;
  }
}
