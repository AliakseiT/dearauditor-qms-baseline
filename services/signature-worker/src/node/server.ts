import { assertBaseConfig, handleRequest, type Env } from "../index.ts";
import type { PinStore } from "../pin-store.ts";
import { FirestoreStore } from "./firestore-store.ts";
import { createHttpServer } from "./http.ts";

function createStore(): PinStore {
  const driver = process.env.PIN_STORE_DRIVER || "firestore";
  switch (driver) {
    case "firestore": {
      const projectId = process.env.FIRESTORE_PROJECT_ID;
      if (!projectId) throw new Error("Missing required configuration: FIRESTORE_PROJECT_ID");
      return new FirestoreStore({
        projectId,
        databaseId: process.env.FIRESTORE_DATABASE_ID || undefined,
        collection: process.env.FIRESTORE_COLLECTION || "signature_credentials",
        emulatorHost: process.env.FIRESTORE_EMULATOR_HOST,
      });
    }
    default:
      throw new Error(`Unsupported PIN_STORE_DRIVER '${driver}'. Supported: firestore.`);
  }
}

const env = { ...process.env, PIN_KV: createStore() } as unknown as Env;
// Fail the revision at startup instead of serving a ceremony that cannot finish.
assertBaseConfig(env);

const port = Number(process.env.PORT || 8080);
const server = createHttpServer((request) => handleRequest(request, env), new URL(env.PUBLIC_BASE_URL).origin);
server.listen(port, () => {
  console.log(`signature-worker ${env.WORKER_VERSION || "dev-unversioned"} listening on ${port}, Node.js ${process.version}`);
});

process.on("SIGTERM", () => server.close(() => process.exit(0)));
