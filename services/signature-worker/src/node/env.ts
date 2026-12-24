import { assertBaseConfig, type Env } from "../index.ts";
import type { PinStore } from "../pin-store.ts";
import { callAws } from "./aws.ts";
import { CosmosStore } from "./cosmos-store.ts";
import { DynamoDbStore } from "./dynamodb-store.ts";
import { FileStore } from "./file-store.ts";
import { FirestoreStore } from "./firestore-store.ts";

type Vars = Record<string, string | undefined>;

/** Builds and checks the service configuration, so a bad deployment fails at startup. */
export async function loadEnv(): Promise<Env> {
  const vars: Vars = { ...process.env };
  // Lambda cannot inject secrets as variables, so they are read once per instance.
  if (vars.AWS_SECRET_ID) {
    const secret = await callAws("secretsmanager", "GetSecretValue", { SecretId: vars.AWS_SECRET_ID });
    Object.assign(vars, JSON.parse(secret.SecretString));
  }
  const env = { ...vars, PIN_KV: createStore(vars) } as unknown as Env;
  assertBaseConfig(env);
  return env;
}

function createStore(vars: Vars): PinStore {
  const required = (name: string): string => {
    const value = vars[name];
    if (!value) throw new Error(`Missing required configuration: ${name}`);
    return value;
  };
  switch (vars.PIN_STORE_DRIVER) {
    case "firestore":
      return new FirestoreStore({
        projectId: required("FIRESTORE_PROJECT_ID"),
        databaseId: vars.FIRESTORE_DATABASE_ID || undefined,
        collection: vars.FIRESTORE_COLLECTION || "signature_credentials",
        emulatorHost: vars.FIRESTORE_EMULATOR_HOST,
      });
    case "dynamodb":
      return new DynamoDbStore({ table: required("DYNAMODB_TABLE") });
    case "cosmos":
      return new CosmosStore({
        endpoint: required("COSMOS_ENDPOINT"),
        database: required("COSMOS_DATABASE"),
        container: required("COSMOS_CONTAINER"),
      });
    case "file":
      return new FileStore({ directory: vars.PIN_STORE_DIR || "/data" });
    default:
      throw new Error("PIN_STORE_DRIVER must be one of: firestore, dynamodb, cosmos, file.");
  }
}
