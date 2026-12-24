/**
 * Storage seam between the signing ceremony and the hosting platform.
 *
 * The shape is the subset of Cloudflare's KVNamespace that the service uses, so
 * the Workers `PIN_KV` binding satisfies it directly. Other platforms provide a
 * driver (see src/node/). `expirationTtl` is cleanup only: the expiry stored
 * inside each record stays authoritative.
 */
export interface PinStore {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

/** A repository as part of a key. Firestore and Cosmos DB do not allow "/" in keys. */
export function repositoryKey(repository: string): string {
  return repository.toLowerCase().replace("/", ":");
}
