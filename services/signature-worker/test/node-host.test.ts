import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { connect, type AddressInfo } from "node:net";
import { after, before, describe, test } from "node:test";
import { createFunctionUrlHandler } from "../src/node/function-url.ts";
import { createHttpServer } from "../src/node/http.ts";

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

describe("Lambda adapter", () => {
  const handler = createFunctionUrlHandler(async (request) => {
    if (request.url.endsWith("/throw")) throw new Error("boom");
    return Response.json({ url: request.url, method: request.method, body: await request.text() }, { status: 201 });
  }, "https://sign.example.test");
  const event = {
    rawPath: "/a", rawQueryString: "b=c%20d", headers: { host: "evil.test" }, isBase64Encoded: false,
    requestContext: { http: { method: "GET" } },
  };

  test("passes the request and response through on the configured origin", async () => {
    const result = await handler(event);
    assert.equal(result.statusCode, 201);
    assert.equal(result.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(result.body), { url: "https://sign.example.test/a?b=c%20d", method: "GET", body: "" });
  });

  test("reads plain and base64 bodies", async () => {
    const post = { ...event, requestContext: { http: { method: "POST" } } };
    assert.equal(JSON.parse((await handler({ ...post, body: "é=1" })).body).body, "é=1");
    const encoded = { ...post, body: Buffer.from("é=1").toString("base64"), isBase64Encoded: true };
    assert.equal(JSON.parse((await handler(encoded)).body).body, "é=1");
  });

  test("rejects an oversized body and hides handler errors", async () => {
    assert.equal((await handler({ ...event, body: "x".repeat(300 * 1024) })).statusCode, 413);
    const failed = await handler({ ...event, rawPath: "/throw", rawQueryString: "" });
    assert.equal(failed.statusCode, 500);
    assert.doesNotMatch(failed.body, /boom/);
  });
});
