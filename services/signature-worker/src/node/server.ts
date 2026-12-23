import { serve } from "@hono/node-server";
import { assertBaseConfig, handleRequest, type Env } from "../index.ts";
import type { PinStore } from "../pin-store.ts";
import { FirestoreStore } from "./firestore-store.ts";

type ClosableStore = PinStore & { close(): Promise<void> };

function createStore(): ClosableStore {
  const driver = process.env.PIN_STORE_DRIVER || "firestore";
  switch (driver) {
    case "firestore":
      return new FirestoreStore({
        projectId: process.env.FIRESTORE_PROJECT_ID,
        databaseId: process.env.FIRESTORE_DATABASE_ID,
        collection: process.env.FIRESTORE_COLLECTION || "signature_credentials",
      });
    default:
      throw new Error(`Unsupported PIN_STORE_DRIVER '${driver}'. Supported: firestore.`);
  }
}

const store = createStore();
const env = { ...process.env, PIN_KV: store } as unknown as Env;
// Fail the revision at startup instead of serving a ceremony that cannot finish.
assertBaseConfig(env);

const server = serve(
  { fetch: (request) => handleRequest(request, env), port: Number(process.env.PORT || 8080) },
  (info) => console.log(`signature-worker ${env.WORKER_VERSION || "dev-unversioned"} listening on ${info.port}`)
);

process.on("SIGTERM", () => {
  server.close(() => {
    void store.close().finally(() => process.exit(0));
  });
});
