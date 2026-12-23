import { randomUUID } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { PinStore } from "../pin-store.ts";

interface Entry {
  value: string;
  expires_at?: number;
}

/**
 * File driver for a single container with a persistent volume. One JSON file per
 * key; `expires_at` is epoch milliseconds. Each write also removes files that
 * have expired, because no platform does it here.
 */
export class FileStore implements PinStore {
  readonly #directory: string;

  constructor(options: { directory: string }) {
    this.#directory = options.directory;
    // Report an unwritable volume at startup, not at the first signature.
    accessSync(this.#directory, constants.R_OK | constants.W_OK);
  }

  async get(key: string): Promise<string | null> {
    const entry = await this.#read(this.#path(key));
    return entry && !isExpired(entry) ? entry.value : null;
  }

  async put(key: string, value: string, options: { expirationTtl?: number } = {}): Promise<void> {
    await this.#removeExpired();
    const ttl = options.expirationTtl;
    const entry: Entry = { value, ...(ttl && { expires_at: Date.now() + ttl * 1000 }) };
    // Rename is atomic, so a crash cannot leave a half-written record.
    const temporary = join(this.#directory, `${randomUUID()}.tmp`);
    await writeFile(temporary, JSON.stringify(entry), { mode: 0o600, flush: true });
    await rename(temporary, this.#path(key));
  }

  async delete(key: string): Promise<void> {
    await rm(this.#path(key), { force: true });
  }

  #path(key: string): string {
    return join(this.#directory, `${encodeURIComponent(key)}.json`);
  }

  async #read(path: string): Promise<Entry | null> {
    try {
      return JSON.parse(await readFile(path, "utf8")) as Entry;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async #removeExpired(): Promise<void> {
    for (const name of await readdir(this.#directory)) {
      if (!name.endsWith(".json")) continue;
      const path = join(this.#directory, name);
      const entry = await this.#read(path);
      if (entry && isExpired(entry)) await rm(path, { force: true });
    }
  }
}

function isExpired(entry: Entry): boolean {
  return entry.expires_at !== undefined && entry.expires_at <= Date.now();
}
