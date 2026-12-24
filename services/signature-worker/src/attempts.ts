import type { PinStore } from "./pin-store.ts";

const MAX_FAILURES = 5;
const PAUSE_SECONDS = 15 * 60;

/**
 * Pauses the entry of a secret after repeated failures.
 *
 * Counting is best effort: Cloudflare KV can take up to a minute to show a
 * change in another region, and none of the stores counts atomically. That
 * slows guessing down far enough for a PIN that expires, and every failure is
 * in the security log.
 */
export class AttemptLimit {
  readonly #store: PinStore;
  readonly #key: string;

  constructor(store: PinStore, purpose: string, githubUserId: number) {
    this.#store = store;
    this.#key = `failures:v1:${purpose}:gh:${githubUserId}`;
  }

  /** Attempts that are left, or 0 while the entry is paused. */
  async left(): Promise<number> {
    return MAX_FAILURES - (await this.#failures());
  }

  /** Counts a failure and returns the attempts that are left. */
  async fail(): Promise<number> {
    const failures = Math.min(MAX_FAILURES, (await this.#failures()) + 1);
    await this.#store.put(
      this.#key,
      JSON.stringify({ failures, expires_at_epoch: Math.floor(Date.now() / 1000) + PAUSE_SECONDS }),
      { expirationTtl: PAUSE_SECONDS }
    );
    return MAX_FAILURES - failures;
  }

  async reset(): Promise<void> {
    if ((await this.#failures()) > 0) await this.#store.delete(this.#key);
  }

  async #failures(): Promise<number> {
    const raw = await this.#store.get(this.#key);
    if (!raw) return 0;
    const { failures, expires_at_epoch } = JSON.parse(raw);
    return expires_at_epoch > Date.now() / 1000 ? Number(failures) : 0;
  }
}

export const PAUSED_TEXT = `Too many wrong attempts. Entry is paused for up to ${PAUSE_SECONDS / 60} minutes.`;
