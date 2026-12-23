import { Firestore, Timestamp } from "@google-cloud/firestore";
import type { PinStore } from "../pin-store.ts";

/**
 * Firestore Native driver. One document per key: `value` holds the record JSON
 * and `expires_at` is a Timestamp that the collection's TTL policy deletes on.
 * TTL deletion can lag by a day, so expired documents are also hidden on read.
 */
export class FirestoreStore implements PinStore {
  readonly #db: Firestore;
  readonly #collection: string;

  constructor(options: { projectId?: string; databaseId?: string; collection: string }) {
    this.#collection = options.collection;
    this.#db = new Firestore({
      ...(options.projectId ? { projectId: options.projectId } : {}),
      ...(options.databaseId ? { databaseId: options.databaseId } : {}),
    });
  }

  async get(key: string): Promise<string | null> {
    const data = (await this.#db.collection(this.#collection).doc(key).get()).data();
    if (!data || typeof data.value !== "string") return null;
    if (data.expires_at instanceof Timestamp && data.expires_at.toMillis() <= Date.now()) return null;
    return data.value;
  }

  async put(key: string, value: string, options: { expirationTtl?: number } = {}): Promise<void> {
    const expiresAt = options.expirationTtl
      ? Timestamp.fromMillis(Date.now() + options.expirationTtl * 1000)
      : null;
    await this.#db.collection(this.#collection).doc(key).set({ value, expires_at: expiresAt });
  }

  async delete(key: string): Promise<void> {
    await this.#db.collection(this.#collection).doc(key).delete();
  }

  async close(): Promise<void> {
    await this.#db.terminate();
  }
}
