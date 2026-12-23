import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { FirestoreStore } from "../src/node/firestore-store.ts";
import { PLATFORMS, SIGNER, hiddenField, login, type Service } from "./helpers.ts";

const KEY = `pin:v1:gh:${SIGNER.id}`;
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

for (const { name, skip, open } of PLATFORMS) {
  describe(`PIN ceremony: ${name}`, { skip }, () => {
    let service: Service;
    beforeEach(async () => { service = await open(); });
    afterEach(() => service.close());

    async function setPin(pin = "123456") {
      const page = await login(service);
      assert.match(page, /Set Your QMS Signature PIN/);
      return service.send("/pin/complete", {
        session_token: hiddenField(page, "session_token"), mode: "setup", pin, pin_confirm: pin,
      });
    }

    test("sets a PIN, attests, then recognises the duplicate and reposts it", async () => {
      const done = await setPin();
      assert.equal(done.status, 200);
      const [attestation] = service.github.attestations();
      const { timestamp, attestation_id, request_comment_url, ...stable } = attestation;
      assert.ok(Date.parse(timestamp));
      assert.match(attestation_id, /^[a-f0-9]{32}$/);
      assert.ok(request_comment_url);
      // The PIN attestation is validated evidence output: any change here needs revalidation.
      assert.deepEqual(stable, {
        version: "PART11-CF-WORKER-V2",
        mode: "cloudflare_worker_github_oauth_pin",
        repository: "acme/qms",
        record_type: "pull_request",
        record_number: 7,
        pr_number: 7,
        target_hash: "a".repeat(64),
        target_hash_scope: "signature_scope",
        meaning_of_signature: "Approved Quality Record",
        signer_role: "Quality Assurance Lead",
        signer_full_name: "Alice Example",
        signer_job_title: "QA Lead",
        user_id: "alice",
        actor_id: SIGNER.id,
        required_signatures: 2,
        signature_index: 1,
        request_comment_id: 1,
        auth_method: "GitHub OAuth App (identity) + QMS PIN",
        pin_verified: true,
        pin_expiring_soon: false,
        linked_to_record: { type: "pull_request", number: 7, repo: "acme/qms", hash: "a".repeat(64) },
      });

      const again = await login(service);
      assert.match(again, /Signature Already Recorded/);
      const repost = await service.send("/attestation/repost", { repost_token: hiddenField(again, "repost_token") });
      assert.equal(repost.status, 200);
      assert.deepEqual(service.github.attestations().map((a) => a.attestation_id), [attestation_id, attestation_id]);
    });

    test("stores only a salted hash and rejects a wrong PIN", async () => {
      await setPin();
      const raw = (await service.store.get(KEY))!;
      assert.ok(!raw.includes("123456"));
      assert.equal(JSON.parse(raw).pin_iterations, 100000);
      service.github.comments.length = 1;

      const session_token = hiddenField(await login(service), "session_token");
      const wrong = await service.send("/pin/complete", { session_token, mode: "verify", pin: "654321" });
      assert.equal(wrong.status, 403);
      assert.equal(service.github.attestations().length, 0);
      const right = await service.send("/pin/complete", { session_token, mode: "verify", pin: "123456" });
      assert.equal(right.status, 200);
      assert.equal(service.github.attestations().length, 1);
    });

    test("applies the 7-day warning and 60-day expiry from the record", async () => {
      await setPin();
      service.github.comments.length = 1;
      const record = JSON.parse((await service.store.get(KEY))!);
      assert.equal(record.expires_at_epoch - record.created_at_epoch, 60 * DAY);
      const put = (expires_at_epoch: number) =>
        service.store.put(KEY, JSON.stringify({ ...record, expires_at_epoch }), { expirationTtl: 60 * DAY });

      await put(now() + 7 * DAY + 60);
      assert.doesNotMatch(await login(service), /expires in less than 7 days/);
      await put(now() + 7 * DAY - 60);
      assert.match(await login(service), /expires in less than 7 days/);
      await put(now() - 1);
      assert.match(await login(service), /Set Your QMS Signature PIN/);
      assert.equal(await service.store.get(KEY), null);
    });

    test("rejects another GitHub account and a tampered session", async () => {
      const session_token = hiddenField(await login(service), "session_token");
      const tampered = await service.send("/pin/complete", {
        session_token: `${session_token.slice(0, -1)}${session_token.endsWith("0") ? "1" : "0"}`,
        mode: "setup", pin: "123456", pin_confirm: "123456",
      });
      assert.equal(tampered.status, 400);
      service.github.oauthUser = { login: "mallory", id: 666 };
      await assert.rejects(login(service), /assigned to @alice/);
      assert.equal(service.github.attestations().length, 0);
    });

    test("accepts a PIN record written by the released Cloudflare worker", async () => {
      // Hash computed independently: PBKDF2-SHA256("123456:pepper", salt, 100000, 32 bytes).
      await service.store.put(KEY, JSON.stringify({
        version: "2", github_user_id: SIGNER.id, github_login: "alice", pin_kdf: "PBKDF2-SHA256",
        pin_iterations: 100000, pin_salt_hex: "000102030405060708090a0b0c0d0e0f",
        pin_hash_hex: "be1521c4b2e75cbd1c07a61d7ec608eca39039d76bf47b5f3e2c1a6d4f97e405",
        created_at_epoch: now() - DAY, expires_at_epoch: now() + 59 * DAY,
      }));
      const done = await service.send("/pin/complete", {
        session_token: hiddenField(await login(service), "session_token"), mode: "verify", pin: "123456",
      });
      assert.equal(done.status, 200);
    });

    test("serves health on both names with the injected version", async () => {
      for (const path of ["/healthz", "/health"]) {
        const response = await service.send(path);
        assert.deepEqual(await response.json(), { ok: true, service: "signature-worker", version: "2026-01-01-test" });
      }
    });
  });
}

test("Firestore driver hides documents past their TTL", { skip: !process.env.FIRESTORE_EMULATOR_HOST }, async () => {
  const store = new FirestoreStore({ projectId: "test", collection: "driver_tests" });
  try {
    await store.put("ttl", "v", { expirationTtl: 60 });
    assert.equal(await store.get("ttl"), "v");
    await store.put("ttl", "v", { expirationTtl: -1 });
    assert.equal(await store.get("ttl"), null);
  } finally {
    await store.delete("ttl");
    await store.close();
  }
});
