// AWS Lambda entry point. Lambda only looks for .js, .mjs, or .cjs handler files.
import { handleRequest } from "../index.ts";
import { loadEnv } from "./env.ts";
import { createFunctionUrlHandler } from "./function-url.ts";

const env = await loadEnv();
console.log(`signature-worker ${env.WORKER_VERSION || "dev-unversioned"} started, Node.js ${process.version}`);

export const handler = createFunctionUrlHandler((request) => handleRequest(request, env), new URL(env.PUBLIC_BASE_URL).origin);
