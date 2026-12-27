import assert from "node:assert/strict";
import { createHash, generateKeyPairSync } from "node:crypto";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { handleRequest, type Env } from "../src/index.ts";
import { createFunctionUrlHandler } from "../src/node/function-url.ts";
import type { PinStore } from "../src/pin-store.ts";
import { STORES } from "./stores.ts";
// esbuild and miniflare are the copies wrangler itself bundles and runs Workers with.

export const BASE_URL = "https://sign.example.test";
export const REPO = "acme/qms";
const MERGE_SHA = "c".repeat(40);
export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const HASH = sha256(`${REPO}:${MERGE_SHA}`);
export const REGISTRY = "matrices/signer_registry.json";
export const TRUST = "matrices/signature_trust.json";
export const SIGNER = { login: "alice", id: 4242 };

const APP_AUTHOR = { user: { login: "acme-qms-bot[bot]", type: "Bot" }, performed_via_github_app: { id: 1, client_id: "Iv23test" } };
export const STRANGER = { user: { login: "mallory", type: "User" }, performed_via_github_app: null };

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

type Vars = Omit<Env, "PIN_KV">;

export function makeVars(overrides: Partial<Vars> = {}): Vars {
  return {
    PUBLIC_BASE_URL: BASE_URL,
    WORKER_VERSION: "2026-01-01-test",
    GITHUB_OAUTH_CLIENT_ID: "client-id",
    GITHUB_OAUTH_CLIENT_SECRET: "client-secret",
    QMS_BOT_APP_ID: "1",
    QMS_BOT_APP_PRIVATE_KEY: privateKey.export({ type: "pkcs1", format: "pem" }).toString(),
    SIGNATURE_STATE_SECRET: "state-secret",
    PIN_PEPPER: "pepper",
    ...overrides,
  };
}

/** In-memory GitHub. Every outbound request the service makes must match a route here. */
export class FakeGithub {
  oauthUser: { login: string; id: number } = { ...SIGNER };
  comments: Array<Record<string, any> & { body: string }> = [];
  /** Files on the default branch. */
  files: Record<string, unknown> = {
    [REGISTRY]: {
      alice: { full_name: "Alice Example", job_title: "QA Lead", github_id: SIGNER.id },
      bob: { full_name: "Bob Example", job_title: "CEO" },
    },
  };
  /** Answers for further API paths below /repos/acme/qms. */
  replies: Record<string, unknown> = {
    "/pulls/7": { title: "Change <the> SOP", merged: true, merge_commit_sha: MERGE_SHA },
  };

  /** Comments on issue 99, for the security log. */
  securityLog: string[] = [];

  constructor() {
    this.addRequest();
  }

  addRequest(context: Record<string, unknown> = {}) {
    this.addComment([
      "<!-- signature-native-signature-request -->",
      "<!-- SIGNATURE_REQUEST_CONTEXT_V1",
      JSON.stringify({
        hash: HASH,
        meaning: "Approved Quality Record",
        required_signatures: 2,
        signers: [
          { signer: "alice", role: "Quality Assurance Lead", signature_index: 1 },
          { signer: "bob", role: "Management Representative", signature_index: 2 },
        ],
        ...context,
      }),
      "-->",
    ].join("\n"));
  }

  /** Comments as the QMS app unless `author` says otherwise. */
  addComment(body: string, author: Record<string, unknown> = APP_AUTHOR) {
    const id = this.comments.length + 1;
    const time = new Date(id * 1000).toISOString();
    this.comments.push({
      id, body, html_url: `https://github.com/${REPO}/issues/7#${id}`, created_at: time, updated_at: time, ...author,
    });
  }

  attestations(): Array<Record<string, any>> {
    return this.comments
      .filter((c) => c.body.startsWith("<!-- SIGNATURE_ATTESTATION_V1 -->"))
      .map((c) => JSON.parse(c.body.match(/```json\n([\s\S]*?)\n```/)![1]));
  }

  async handle(request: Request): Promise<Response> {
    const api = request.url.replace("https://api.github.com", "");
    if (request.url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "user-token" });
    if (api === "/user") return Response.json(this.oauthUser);
    if (api === `/repos/${REPO}`) return Response.json({ full_name: REPO });
    if (api === `/repos/${REPO}/installation`) return Response.json({ id: 99 });
    if (api === "/app/installations/99/access_tokens") {
      return Response.json({ token: "app-token", expires_at: new Date(Date.now() + 3600_000).toISOString() });
    }
    const local = api.replace(`/repos/${REPO}`, "");
    if (local.startsWith("/contents/")) {
      const file = this.files[local.replace("/contents/", "")];
      if (file === undefined) return Response.json({ message: "Not Found" }, { status: 404 });
      if (file instanceof Error) return Response.json({ message: file.message }, { status: 500 });
      return Response.json({ encoding: "base64", content: Buffer.from(JSON.stringify(file)).toString("base64") });
    }
    if (request.method === "POST" && local === "/issues/99/comments") {
      this.securityLog.push(((await request.json()) as { body: string }).body);
      return Response.json({ id: 1 });
    }
    if (request.method === "GET" && local in this.replies) return Response.json(this.replies[local]);
    if (api.startsWith(`/repos/${REPO}/issues/7/comments`)) {
      if (request.method === "GET") {
        const page = Number(new URL(request.url).searchParams.get("page") || 1);
        return Response.json(this.comments.slice((page - 1) * 100, page * 100));
      }
      this.addComment(((await request.json()) as { body: string }).body);
      return Response.json({ id: this.comments.length });
    }
    throw new Error(`Unexpected outbound request: ${request.method} ${request.url}`);
  }

  /** Answers this process's own fetch calls until the returned function is called. */
  install(): () => void {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      const isEmulator = ["127.0.0.1", "localhost"].includes(new URL(request.url).hostname);
      return isEmulator ? realFetch(request) : this.handle(request);
    };
    return () => { globalThis.fetch = realFetch; };
  }
}

/** The service on one hosting platform, wired to a fake GitHub. */
export interface Service {
  store: PinStore;
  github: FakeGithub;
  send(path: string, fields?: Record<string, string>): Promise<Response>;
  close(): Promise<void>;
}

type Serve = (request: Request) => Promise<Response>;

async function openInProcess(store: PinStore, overrides: Partial<Vars>, wrap = (serve: Serve): Serve => serve): Promise<Service> {
  const github = new FakeGithub();
  const uninstall = github.install();
  const env: Env = { ...makeVars(overrides), PIN_KV: store };
  const serve = wrap((request) => handleRequest(request, env));
  return {
    store,
    github,
    send: (path, fields) => serve(new Request(`${BASE_URL}${path}`, requestInit(fields))),
    close: async () => uninstall(),
  };
}

/** Passes requests through the Lambda adapter in the event format of a function URL. */
function viaFunctionUrl(serve: Serve): Serve {
  const handler = createFunctionUrlHandler(serve, BASE_URL);
  return async (request) => {
    const url = new URL(request.url);
    const result = await handler({
      rawPath: url.pathname, rawQueryString: url.search.slice(1), headers: Object.fromEntries(request.headers),
      body: Buffer.from(await request.arrayBuffer()).toString("base64"), isBase64Encoded: true,
      requestContext: { http: { method: request.method } },
    });
    return new Response(result.body, { status: result.statusCode, headers: result.headers });
  };
}

function requestInit(fields?: Record<string, string>) {
  return fields ? { method: "POST", body: new URLSearchParams(fields) } : {};
}

let workerBundle: Promise<string> | undefined;

function bundleWorker(): Promise<string> {
  workerBundle ??= build({
    entryPoints: [new URL("../src/index.ts", import.meta.url).pathname],
    bundle: true, format: "esm", write: false, target: "es2022",
  }).then((result) => result.outputFiles[0].text);
  return workerBundle;
}

export const PLATFORMS: Array<{ name: string; skip: boolean; open(overrides?: Partial<Vars>): Promise<Service> }> = [
  ...STORES.map(({ name, skip, open }) => ({
    name: `Node with ${name}`,
    skip,
    open: async (overrides: Partial<Vars> = {}) => openInProcess(await open(), overrides),
  })),
  {
    name: "Lambda function URL",
    skip: false,
    open: async (overrides = {}) => openInProcess(await STORES[0].open(), overrides, viaFunctionUrl),
  },
  {
    name: "Workers runtime with KV",
    skip: false,
    open: async (overrides = {}) => {
      const github = new FakeGithub();
      const miniflare = new Miniflare(convertV4MiniflareOptions({
        modules: true,
        script: await bundleWorker(),
        compatibilityDate: "2026-03-02",
        bindings: { ...makeVars(overrides) },
        kvNamespaces: ["PIN_KV"],
        outboundService: (async (request: Request) => github.handle(request)) as never,
      }));
      return {
        store: (await miniflare.getKVNamespace("PIN_KV")) as unknown as PinStore,
        github,
        send: async (path, fields) =>
          (await miniflare.dispatchFetch(`${BASE_URL}${path}`, { ...requestInit(fields), redirect: "manual" })) as unknown as Response,
        close: () => miniflare.dispose(),
      };
    },
  },
];

export function hiddenField(page: string, name: string): string {
  const match = page.match(new RegExp(`name="${name}" value="([^"]+)"`));
  assert.ok(match, `page has no hidden field '${name}'`);
  return match[1];
}

/** Runs /auth/start and /auth/callback, returning the page shown after GitHub login. */
export async function login(service: Service, signer = SIGNER.login): Promise<string> {
  return finishLogin(service, await service.send("/auth/start", { repo: REPO, pr: "7", signer }));
}

/** Logs in as `github.oauthUser` and returns the page after it. */
export async function finishLogin(service: Service, start: Response): Promise<string> {
  assert.equal(start.status, 302);
  const target = new URL(start.headers.get("location")!);
  assert.equal(target.searchParams.get("redirect_uri"), `${BASE_URL}/auth/callback`);
  const callback = await service.send(`/auth/callback?code=x&state=${encodeURIComponent(target.searchParams.get("state")!)}`);
  const page = await callback.text();
  assert.equal(callback.status, 200, page);
  return page;
}

/** The WebAuthn options that a page gives to the browser. */
export function optionsOf(page: string, kind: "create" | "get"): { challenge: string; [key: string]: any } {
  const match = page.match(new RegExp(`data-passkey="${kind}" data-options="([^"]+)"`));
  assert.ok(match, `page has no passkey '${kind}' form`);
  return JSON.parse(match[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"));
}

/** A signing key of the service, with its entry for the trust file. */
export function newKey() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const kid = createHash("sha256").update(publicKey.export({ type: "spki", format: "der" })).digest("base64url");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return { pem, publicKey, kid, entry: { kid, public_key_pem: publicKey.export({ type: "spki", format: "pem" }).toString(), valid_from: "1970-01-01T00:00:00Z" } };
}
