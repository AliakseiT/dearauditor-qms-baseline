import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test } from "node:test";
import { HASH, PLATFORMS, REPO, SIGNER, STRANGER, TRUST, hiddenField, login, type Service } from "./helpers.ts";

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
      const { timestamp, attestation_id, request_comment_url, pin_set_at, ...stable } = attestation;
      assert.ok(Date.parse(timestamp));
      assert.equal(Date.parse(pin_set_at) / 1000, JSON.parse((await service.store.get(KEY))!).created_at_epoch);
      assert.match(attestation_id, /^[a-f0-9]{32}$/);
      assert.ok(request_comment_url);
      // The PIN attestation is validated evidence output: any change here needs revalidation.
      assert.deepEqual(stable, {
        version: "PART11-CF-WORKER-V3",
        service_version: "2026-01-01-test",
        mode: "cloudflare_worker_github_oauth_pin",
        policy: "standard",
        repository: "acme/qms",
        record_type: "pull_request",
        record_number: 7,
        pr_number: 7,
        target_hash: HASH,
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
        linked_to_record: { type: "pull_request", number: 7, repo: "acme/qms", hash: HASH },
      });

      const again = await login(service);
      assert.match(again, /Signature Already Recorded/);
      const repost = await service.send("/attestation/repost", { repost_token: hiddenField(again, "repost_token") });
      assert.equal(repost.status, 200);
      assert.deepEqual(service.github.attestations().map((a) => a.attestation_id), [attestation_id, attestation_id]);
    });

    test("ignores requests and attestations that the QMS app did not post", async () => {
      await setPin();
      const [request, attestation] = service.github.comments.map((c) => c.body);
      service.github.comments.length = 1;
      service.github.addComment(attestation, STRANGER);
      service.github.addComment(attestation);
      service.github.comments[2].updated_at = "2030-01-01T00:00:00Z";
      service.github.addComment(request.replace("Approved Quality Record", "Forged meaning"), STRANGER);

      const page = await login(service);
      assert.match(page, /Approved Quality Record/);
      assert.doesNotMatch(page, /Signature Already Recorded|Forged meaning/);
    });

    test("does not sign a request that was edited, and does not fall back to an older one", async () => {
      const [request] = service.github.comments;
      service.github.addComment(request.body);
      service.github.comments[1].updated_at = "2030-01-01T00:00:00Z";
      const page = await service.send(`/sign?repo=${REPO}&pr=7&signer=alice`);
      assert.equal(page.status, 409);
      assert.match(await page.text(), /This signature request was changed/);
    });

    test("finds the request and the attestation on a record with many comments", async () => {
      service.github.comments.unshift(...Array.from({ length: 150 }, (_, i) => ({ id: 9000 + i, body: "chat", ...STRANGER })));
      await setPin();
      assert.match(await login(service), /Signature Already Recorded/);
    });

    test("stores only a salted hash and rejects a wrong PIN", async () => {
      await setPin();
      const raw = (await service.store.get(KEY))!;
      assert.ok(!raw.includes("123456"));
      assert.equal(JSON.parse(raw).pin_iterations, 100000);
      service.github.comments.length = 1;

      const session_token = hiddenField(await login(service), "session_token");
      const wrong = await service.send("/pin/complete", { session_token, mode: "verify", pin: "654321" });
      assert.equal(wrong.status, 400);
      const page = await wrong.text();
      assert.match(page, /Wrong PIN\. 4 tries left/);
      assert.equal(hiddenField(page, "session_token"), session_token, "the signer can try again on the same page");
      assert.equal(service.github.attestations().length, 0);
      const right = await service.send("/pin/complete", { session_token, mode: "verify", pin: "123456" });
      assert.equal(right.status, 200);
      assert.equal(service.github.attestations().length, 1);
    });

    test("pauses PIN entry after 5 wrong PINs, and reports it", async () => {
      service.github.files[TRUST] = { repositories: { [REPO]: { security_log: `${REPO}#99` } } };
      await setPin();
      service.github.comments.length = 1;
      service.github.securityLog.length = 0;
      const session_token = hiddenField(await login(service), "session_token");
      const enter = async (fields: Record<string, string>) => (await service.send("/pin/complete", { session_token, ...fields })).text();
      for (let i = 0; i < 4; i += 1) assert.match(await enter({ mode: "verify", pin: "654321" }), /Wrong PIN/);
      assert.equal(service.github.securityLog.length, 0);
      assert.match(await enter({ mode: "verify", pin: "654321" }), /Entry is paused/);
      assert.match(await enter({ mode: "verify", pin: "123456" }), /Entry is paused/);
      assert.match(await enter({ mode: "setup", pin: "111222", pin_confirm: "111222" }), /Entry is paused/);
      assert.equal(service.github.attestations().length, 0);

      assert.equal(service.github.securityLog.length, 1);
      assert.match(service.github.securityLog[0], /@alice entered a wrong PIN 5 times/);
      assert.doesNotMatch(service.github.securityLog[0], /654321|123456/);
      const event = JSON.parse(service.github.securityLog[0].match(/```json\n([\s\S]*?)\n```/)![1]);
      assert.equal(event.event, "pin_paused");
      assert.equal(event.actor_id, SIGNER.id);

      const [key] = [`failures:v1:pin:gh:${SIGNER.id}`];
      await service.store.put(key, JSON.stringify({ failures: 5, expires_at_epoch: now() - 1 }), { expirationTtl: DAY });
      assert.match(await enter({ mode: "verify", pin: "123456" }), /Signature Recorded/);
    });

    test("signs although the security log cannot be reached", async () => {
      service.github.files[TRUST] = { repositories: { [REPO]: { security_log: "not an issue" } } };
      assert.equal((await setPin()).status, 200);
      assert.equal(service.github.attestations().length, 1);
    });

    test("records when the PIN in use was set, also after a reset", async () => {
      await setPin();
      const record = JSON.parse((await service.store.get(KEY))!);
      const created = now() - 10 * DAY;
      await service.store.put(KEY, JSON.stringify({ ...record, created_at_epoch: created }), { expirationTtl: DAY });
      const sign = async (fields: Record<string, string>) => {
        service.github.comments.length = 1;
        const session_token = hiddenField(await login(service), "session_token");
        assert.equal((await service.send("/pin/complete", { session_token, ...fields })).status, 200);
        return Date.parse(service.github.attestations()[0].pin_set_at) / 1000;
      };
      assert.equal(await sign({ mode: "verify", pin: "123456" }), created);
      assert.ok(await sign({ mode: "setup", pin: "654321", pin_confirm: "654321" }) >= now() - 60);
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
