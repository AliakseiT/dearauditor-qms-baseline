import type { PinStore } from "../pin-store.ts";
import { callAws } from "./aws.ts";

/**
 * DynamoDB driver. One item per key: `value` holds the record JSON and
 * `expires_at` (epoch seconds) is the table's TTL attribute. TTL deletion can
 * lag by days, so expired items are also hidden on read.
 */
export class DynamoDbStore implements PinStore {
  readonly #table: string;

  constructor(options: { table: string }) {
    this.#table = options.table;
  }

  async get(key: string): Promise<string | null> {
    const { Item } = await callAws("dynamodb", "GetItem", {
      TableName: this.#table, Key: { id: { S: key } }, ConsistentRead: true,
    });
    if (Item?.expires_at && Number(Item.expires_at.N) * 1000 <= Date.now()) return null;
    return Item?.value.S ?? null;
  }

  async put(key: string, value: string, options: { expirationTtl?: number } = {}): Promise<void> {
    const ttl = options.expirationTtl;
    await callAws("dynamodb", "PutItem", {
      TableName: this.#table,
      Item: {
        id: { S: key },
        value: { S: value },
        ...(ttl && { expires_at: { N: String(Math.floor(Date.now() / 1000) + ttl) } }),
      },
    });
  }

  async delete(key: string): Promise<void> {
    await callAws("dynamodb", "DeleteItem", { TableName: this.#table, Key: { id: { S: key } } });
  }
}
