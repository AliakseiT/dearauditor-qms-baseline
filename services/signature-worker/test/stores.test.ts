import assert from "node:assert/strict";
import { mkdtemp, readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { callAws, signedHeaders } from "../src/node/aws.ts";
import { CosmosStore } from "../src/node/cosmos-store.ts";
import { FileStore } from "../src/node/file-store.ts";
import { FirestoreStore } from "../src/node/firestore-store.ts";
import { STORES } from "./stores.ts";

for (const { name, skip, open } of STORES) {
  test(`${name}: stores, replaces, expires, and deletes`, { skip }, async () => {
    const store = await open();
    assert.equal(await store.get("missing"), null);
    await store.put("a:b", 'quote " and é', { expirationTtl: 60 });
    assert.equal(await store.get("a:b"), 'quote " and é');
    await store.put("a:b", "expired", { expirationTtl: -1 });
    assert.equal(await store.get("a:b"), null);
    await store.put("a:b", "no expiry");
    await store.put("a:c", "other");
    assert.equal(await store.get("a:b"), "no expiry");
    await store.delete("a:b");
    await store.delete("a:b");
    assert.equal(await store.get("a:b"), null);
    assert.equal(await store.get("a:c"), "other");
  });
}

/** Replaces fetch while `run` executes and returns the requests it received. */
async function recordFetch(respond: (url: string) => Response, run: () => Promise<void>) {
  const calls: Array<{ line: string; headers: Headers }> = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    calls.push({ line: `${init?.method ?? "GET"} ${input}`, headers: new Headers(init?.headers) });
    return respond(String(input));
  };
  try {
    await run();
  } finally {
    globalThis.fetch = realFetch;
  }
  return calls;
}

test("Firestore: uses and caches the service account token, and reports failures without details", async () => {
  let status = 404;
  const calls = await recordFetch(
    (url) => url.includes("metadata.google.internal")
      ? Response.json({ access_token: "tok", expires_in: 3600 })
      : new Response("private detail", { status }),
    async () => {
      const store = new FirestoreStore({ projectId: "p", databaseId: "db", collection: "c" });
      assert.equal(await store.get("pin:v1:gh:1"), null);
      status = 403;
      await assert.rejects(store.get("pin:v1:gh:1"), { message: "Credential store GET failed (403)." });
      status = 404;
      await assert.rejects(store.put("k", "v"), /PATCH failed \(404\)/);
    },
  );
  const document = "GET https://firestore.googleapis.com/v1/projects/p/databases/db/documents/c/pin%3Av1%3Agh%3A1";
  assert.deepEqual(calls.slice(0, 3).map((call) => call.line), [
    "GET http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token", document, document,
  ]);
  assert.equal(calls[0].headers.get("metadata-flavor"), "Google");
  assert.equal(calls[1].headers.get("authorization"), "Bearer tok");
});

test("Cosmos DB: uses and caches the managed identity token, and reports failures without details", async (t) => {
  const saved = { ...process.env };
  t.after(() => { process.env = saved; });
  Object.assign(process.env, { IDENTITY_ENDPOINT: "http://localhost:42356/msi/token", IDENTITY_HEADER: "guid", AZURE_CLIENT_ID: "client" });
  let status = 404;
  const calls = await recordFetch(
    (url) => url.includes("/msi/token")
      ? Response.json({ access_token: "to+k/en=", expires_on: String(Math.floor(Date.now() / 1000) + 3600) })
      : new Response("private detail", { status }),
    async () => {
      const store = new CosmosStore({ endpoint: "https://acct.documents.azure.com:443/", database: "db", container: "c" });
      assert.equal(await store.get("pin:v1:gh:1"), null);
      status = 403;
      await assert.rejects(store.get("pin:v1:gh:1"), { message: "Credential store GET failed (403)." });
      status = 404;
      await assert.rejects(store.put("k", "v"), /POST failed \(404\)/);
    },
  );
  const document = "GET https://acct.documents.azure.com/dbs/db/colls/c/docs/pin%3Av1%3Agh%3A1";
  assert.deepEqual(calls.slice(0, 3).map((call) => call.line), [
    "GET http://localhost:42356/msi/token?api-version=2019-08-01&resource=https%3A%2F%2Facct.documents.azure.com&client_id=client",
    document, document,
  ]);
  assert.equal(calls[0].headers.get("x-identity-header"), "guid");
  assert.equal(calls[1].headers.get("authorization"), "type%3Daad%26ver%3D1.0%26sig%3Dto%2Bk%2Fen%3D");
});

describe("AWS requests", () => {
  test("signature matches the one Amazon's botocore produces", () => {
    // Expected value generated with botocore.auth.SigV4Auth. DynamoDB Local does not check signatures.
    const headers = signedHeaders({
      service: "dynamodb", region: "eu-central-1", host: "dynamodb.eu-central-1.amazonaws.com",
      headers: { "content-type": "application/x-amz-json-1.0", "x-amz-target": "DynamoDB_20120810.GetItem" },
      body: '{"TableName":"t","é":1}',
      credentials: { accessKeyId: "AKIDEXAMPLE", secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY", sessionToken: "session/token+=" },
      now: new Date("2026-01-02T03:04:05.678Z"),
    });
    assert.equal(headers["x-amz-date"], "20260102T030405Z");
    assert.equal(headers.authorization, "AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/20260102/eu-central-1/dynamodb/aws4_request, "
      + "SignedHeaders=content-type;host;x-amz-date;x-amz-security-token;x-amz-target, "
      + "Signature=4c7d1ab8457cb43884efd84cda9a8c8a3edbce014fd00556ca648b6336c0fac2");
  });

  test("go to the regional endpoint and report failures without details", async (t) => {
    const saved = { ...process.env };
    t.after(() => { process.env = saved; });
    delete process.env.AWS_ENDPOINT_URL;
    Object.assign(process.env, { AWS_REGION: "eu-central-1", AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" });
    const calls = await recordFetch(() => new Response("private detail", { status: 400 }), async () => {
      await assert.rejects(callAws("secretsmanager", "GetSecretValue", {}), { message: "AWS secretsmanager GetSecretValue failed (400)." });
    });
    assert.equal(calls[0].line, "POST https://secretsmanager.eu-central-1.amazonaws.com/");
  });
});

test("files: private to the service, removed after expiry, and checked at startup", async () => {
  const directory = await mkdtemp(join(tmpdir(), "signature-store-"));
  const store = new FileStore({ directory });
  await store.put("old", "v", { expirationTtl: -1 });
  await store.put("../new", "v");
  assert.deepEqual(await readdir(directory), ["..%2Fnew.json"]);
  assert.equal((await stat(join(directory, "..%2Fnew.json"))).mode & 0o777, 0o600);
  assert.throws(() => new FileStore({ directory: join(directory, "missing") }), /ENOENT/);
});
