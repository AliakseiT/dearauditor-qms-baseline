import { handleRequest } from "../index.ts";
import { loadEnv } from "./env.ts";
import { createHttpServer } from "./http.ts";

const env = await loadEnv();
const port = Number(process.env.PORT || 8080);
const server = createHttpServer((request) => handleRequest(request, env), new URL(env.PUBLIC_BASE_URL).origin);
server.listen(port, () => {
  console.log(`signature-worker ${env.WORKER_VERSION || "dev-unversioned"} listening on ${port}, Node.js ${process.version}`);
});

process.on("SIGTERM", () => server.close(() => process.exit(0)));
