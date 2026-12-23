import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { handleRequest, type Env } from "../src/index.ts";
import { FirestoreStore } from "../src/node/firestore-store.ts";
import type { PinStore } from "../src/pin-store.ts";
// esbuild and miniflare are the copies wrangler itself bundles and runs Workers with.

export const BASE_URL = "https://sign.example.test";
export const HASH = "a".repeat(64);
export const REPO = "acme/qms";
export const SIGNER = { login: "alice", id: 4242 };

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

export class MemoryStore implements PinStore {
  readonly entries = new Map<string, { value: string; ttl?: number }>();
  async get(key: string) { return this.entries.get(key)?.value ?? null; }
  async put(key: string, value: string, options?: { expirationTtl?: number }) {
    this.entries.set(key, { value, ttl: options?.expirationTtl });
  }
  async delete(key: string) { this.entries.delete(key); }
}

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
  comments: Array<{ id: number; html_url: string; body: string; created_at: string; user: { login: string } }> = [];

  constructor() {
    this.addComment("github-actions[bot]", [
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
      }),
      "-->",
    ].join("\n"));
  }

  addComment(login: string, body: string) {
    const id = this.comments.length + 1;
    this.comments.push({
      id, body, html_url: `https://github.com/${REPO}/issues/7#${id}`,
      created_at: new Date(id * 1000).toISOString(), user: { login },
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
    if (api === `/repos/${REPO}/contents/matrices/signer_registry.json`) {
      const registry = {
        alice: { full_name: "Alice Example", job_title: "QA Lead" },
        bob: { full_name: "Bob Example", job_title: "CEO" },
      };
      return Response.json({ encoding: "base64", content: Buffer.from(JSON.stringify(registry)).toString("base64") });
    }
    if (api.startsWith(`/repos/${REPO}/issues/7/comments`)) {
      if (request.method === "GET") return Response.json(this.comments);
      this.addComment("dearauditor-qms-baseline-bot[bot]", ((await request.json()) as { body: string }).body);
      return Response.json({ id: this.comments.length });
    }
    throw new Error(`Unexpected outbound request: ${request.method} ${request.url}`);
  }

  /** Answers this process's own fetch calls until the returned function is called. */
  install(): () => void {
    const realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
      const request = new Request(input, init);
      const isStore = new URL(request.url).host === process.env.FIRESTORE_EMULATOR_HOST;
      return isStore ? realFetch(request) : this.handle(request);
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

async function openInProcess(store: PinStore, overrides: Partial<Vars>): Promise<Service> {
  const github = new FakeGithub();
  const uninstall = github.install();
  const env: Env = { ...makeVars(overrides), PIN_KV: store };
  return {
    store,
    github,
    send: (path, fields) => handleRequest(new Request(`${BASE_URL}${path}`, requestInit(fields)), env),
    close: async () => uninstall(),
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
  {
    name: "Node with in-memory store",
    skip: false,
    open: (overrides = {}) => openInProcess(new MemoryStore(), overrides),
  },
  {
    name: "Node with Firestore emulator",
    skip: !process.env.FIRESTORE_EMULATOR_HOST,
    open: (overrides = {}) => {
      // A fresh collection per service keeps test files independent.
      const store = new FirestoreStore({
        projectId: "test", collection: `test_${randomUUID()}`, emulatorHost: process.env.FIRESTORE_EMULATOR_HOST,
      });
      return openInProcess(store, overrides);
    },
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
  const start = await service.send("/auth/start", { repo: REPO, pr: "7", signer });
  assert.equal(start.status, 302);
  const target = new URL(start.headers.get("location")!);
  assert.equal(target.searchParams.get("redirect_uri"), `${BASE_URL}/auth/callback`);
  const callback = await service.send(`/auth/callback?code=x&state=${encodeURIComponent(target.searchParams.get("state")!)}`);
  const page = await callback.text();
  assert.equal(callback.status, 200, page);
  return page;
}
