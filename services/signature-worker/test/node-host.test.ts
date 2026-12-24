import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { connect, type AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { FirestoreStore } from "../src/node/firestore-store.ts";
import { createHttpServer } from "../src/node/http.ts";

const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;

test("the service ships without npm dependencies", async () => {
  const manifest = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  assert.deepEqual(Object.keys(manifest.dependencies ?? {}), []);
});

describe("HTTP adapter", () => {
  let port: number;
  const server = createHttpServer(async (request) => {
    const url = new URL(request.url);
    if (url.pathname === "/throw") throw new Error("boom");
    if (url.pathname === "/redirect") return Response.redirect("https://example.test/next", 302);
    return Response.json({ url: request.url, method: request.method, accept: request.headers.get("accept"), body: await request.text() });
  }, "https://sign.example.test");
  before(async () => {
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = (server.address() as AddressInfo).port;
  });
  after(() => server.close());
  const call = (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}${path}`, init);

  /** Sends a request line that fetch would not send. */
  const raw = (line: string) => new Promise<string>((resolve, reject) => {
    let text = "";
    const socket = connect(port, "127.0.0.1", () => socket.write(`${line}\r\nHost: evil.test\r\nConnection: close\r\n\r\n`));
    socket.on("data", (chunk) => { text += chunk; }).on("end", () => resolve(text)).on("error", reject);
  });

  test("passes method, headers, and body, and uses the configured origin", async () => {
    const response = await call("/a?b=c", { method: "POST", headers: { accept: "x/y" }, body: "é=1" });
    assert.deepEqual(await response.json(), { url: "https://sign.example.test/a?b=c", method: "POST", accept: "x/y", body: "é=1" });
  });

  test("passes redirects through", async () => {
    const response = await call("/redirect", { redirect: "manual" });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get("location"), "https://example.test/next");
  });

  test("answers HEAD without a body", async () => {
    const response = await call("/", { method: "HEAD" });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "");
  });

  test("rejects an oversized body and hides handler errors", async () => {
    assert.equal((await call("/", { method: "POST", body: "x".repeat(300 * 1024) })).status, 413);
    const failed = await call("/throw");
    assert.equal(failed.status, 500);
    assert.doesNotMatch(await failed.text(), /boom/);
  });

  test("a request target cannot change the origin", async () => {
    assert.match(await raw("GET //evil.test/x HTTP/1.1"), /"url":"https:\/\/sign\.example\.test\/\/evil\.test\/x"/);
    assert.match(await raw("GET http://evil.test/x HTTP/1.1"), /^HTTP\/1\.1 400/);
  });
});

describe("Firestore driver", () => {
  test("stores, replaces, expires, and deletes", { skip: !emulatorHost }, async () => {
    const store = new FirestoreStore({ projectId: "test", collection: "driver_tests", emulatorHost });
    assert.equal(await store.get("missing"), null);
    await store.put("a:b", 'quote " and é', { expirationTtl: 60 });
    assert.equal(await store.get("a:b"), 'quote " and é');
    await store.put("a:b", "expired", { expirationTtl: -1 });
    assert.equal(await store.get("a:b"), null);
    await store.put("a:b", "no expiry");
    assert.equal(await store.get("a:b"), "no expiry");
    await store.delete("a:b");
    await store.delete("a:b");
    assert.equal(await store.get("a:b"), null);
  });

  test("uses and caches the service account token, and reports failures without details", async () => {
    const calls: string[] = [];
    let status = 404;
    const realFetch = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      calls.push(`${init?.method ?? "GET"} ${input} ${headers.get("authorization") ?? headers.get("metadata-flavor")}`);
      return String(input).includes("metadata.google.internal")
        ? Response.json({ access_token: "tok", expires_in: 3600 })
        : new Response("private detail", { status });
    };
    try {
      const store = new FirestoreStore({ projectId: "p", databaseId: "db", collection: "c" });
      assert.equal(await store.get("pin:v1:gh:1"), null);
      status = 403;
      await assert.rejects(store.get("pin:v1:gh:1"), { message: "Credential store GET failed (403)." });
      status = 404;
      await assert.rejects(store.put("k", "v"), /PATCH failed \(404\)/);
    } finally {
      globalThis.fetch = realFetch;
    }
    const document = "https://firestore.googleapis.com/v1/projects/p/databases/db/documents/c/pin%3Av1%3Agh%3A1";
    assert.deepEqual(calls.slice(0, 3), [
      "GET http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token Google",
      `GET ${document} Bearer tok`,
      `GET ${document} Bearer tok`,
    ]);
  });
});
