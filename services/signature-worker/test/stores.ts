import { createHmac, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { callAws } from "../src/node/aws.ts";
import { CosmosStore } from "../src/node/cosmos-store.ts";
import { DynamoDbStore } from "../src/node/dynamodb-store.ts";
import { FileStore } from "../src/node/file-store.ts";
import { FirestoreStore } from "../src/node/firestore-store.ts";
import type { PinStore } from "../src/pin-store.ts";

const { FIRESTORE_EMULATOR_HOST, DYNAMODB_EMULATOR_URL, COSMOS_EMULATOR_URL, REQUIRE_EMULATORS } = process.env;

/** Every Node storage driver. Those that need an emulator are skipped without one, unless REQUIRE_EMULATORS is set. */
export const STORES: Array<{ name: string; skip: boolean; open(): Promise<PinStore> }> = [
  {
    name: "files",
    skip: false,
    open: async () => new FileStore({ directory: await mkdtemp(join(tmpdir(), "signature-store-")) }),
  },
  { name: "Firestore", skip: !FIRESTORE_EMULATOR_HOST && !REQUIRE_EMULATORS, open: openFirestore },
  { name: "DynamoDB", skip: !DYNAMODB_EMULATOR_URL && !REQUIRE_EMULATORS, open: openDynamoDb },
  { name: "Cosmos DB", skip: !COSMOS_EMULATOR_URL && !REQUIRE_EMULATORS, open: openCosmos },
];

// Each opener returns an empty store, which keeps test files independent.

async function openFirestore(): Promise<PinStore> {
  return new FirestoreStore({ projectId: "test", collection: `test_${randomUUID()}`, emulatorHost: required(FIRESTORE_EMULATOR_HOST) });
}

async function openDynamoDb(): Promise<PinStore> {
  Object.assign(process.env, {
    AWS_ENDPOINT_URL: required(DYNAMODB_EMULATOR_URL), AWS_REGION: "eu-central-1",
    AWS_ACCESS_KEY_ID: "test", AWS_SECRET_ACCESS_KEY: "test",
  });
  const table = `test_${randomUUID()}`;
  await callAws("dynamodb", "CreateTable", {
    TableName: table, BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [{ AttributeName: "id", AttributeType: "S" }],
    KeySchema: [{ AttributeName: "id", KeyType: "HASH" }],
  });
  return new DynamoDbStore({ table });
}

async function openCosmos(): Promise<PinStore> {
  const endpoint = required(COSMOS_EMULATOR_URL);
  await startIdentityEndpoint();
  const database = `test_${randomUUID()}`;
  await cosmosAdmin(endpoint, "dbs", "", "dbs", { id: database });
  await cosmosAdmin(endpoint, `dbs/${database}/colls`, `dbs/${database}`, "colls", {
    id: "credentials", partitionKey: { paths: ["/id"], kind: "Hash" }, defaultTtl: -1,
  });
  return new CosmosStore({ endpoint, database, container: "credentials" });
}

/** Creating databases and containers needs the account key; the service itself never has it. */
async function cosmosAdmin(endpoint: string, path: string, link: string, type: string, body: object) {
  const key = "C2y6yDjf5/R+ob0N8A7Cgv30VRDJIWEHLM+4QDU5DE2nQ9nDuVTqobD4b8mGGyPMbIZnqyMsEcaGQy67XIw/Jw=="; // public emulator key
  const date = new Date().toUTCString();
  const signature = createHmac("sha256", Buffer.from(key, "base64"))
    .update(`post\n${type}\n${link}\n${date.toLowerCase()}\n\n`).digest("base64");
  const response = await fetch(`${endpoint}/${path}`, {
    method: "POST",
    headers: {
      authorization: encodeURIComponent(`type=master&ver=1.0&sig=${signature}`),
      "content-type": "application/json", "x-ms-date": date, "x-ms-version": "2018-12-31",
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`Emulator setup failed: ${response.status} ${await response.text()}`);
}

/** Stands in for the token endpoint that Container Apps gives each container. */
async function startIdentityEndpoint() {
  if (process.env.IDENTITY_ENDPOINT) return;
  const server = createServer((_, response) => {
    response.end(JSON.stringify({ access_token: "token", expires_on: String(Math.floor(Date.now() / 1000) + 3600) }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  server.unref();
  Object.assign(process.env, {
    IDENTITY_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}/token`, IDENTITY_HEADER: "header",
  });
}

function required(value: string | undefined): string {
  if (!value) throw new Error("REQUIRE_EMULATORS is set, but an emulator address is missing.");
  return value;
}
