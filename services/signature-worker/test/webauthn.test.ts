import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { ES256, RS256, fromBase64Url, verifyAssertion, verifyRegistration } from "../src/webauthn.ts";
import { Authenticator } from "./authenticator.ts";

const rp = { origin: "https://sign.example.test", id: "sign.example.test" };
const challenge = new Uint8Array(32).fill(7);
const options = { challenge: Buffer.from(challenge).toString("base64url") };

/** Flips one bit of a base64url field. */
function corrupt(value: string, index: number): string {
  const bytes = Buffer.from(value, "base64url");
  bytes[(index + bytes.length) % bytes.length] ^= 1;
  return bytes.toString("base64url");
}

async function register(device: Authenticator) {
  const response = JSON.parse(device.create(options));
  return { id: response.id, ...(await verifyRegistration(response, challenge, rp)) };
}

for (const [name, algorithm] of [["ES256", ES256], ["RS256", RS256]] as const) {
  describe(`WebAuthn ${name}`, () => {
    test("accepts many signatures from a registered key", async () => {
      // ES256 signatures vary in DER length, so one sample would not cover the conversion.
      const device = new Authenticator(rp.origin, algorithm);
      const credential = await register(device);
      for (let i = 0; i < (algorithm === ES256 ? 2000 : 20); i += 1) {
        await verifyAssertion(JSON.parse(device.get(options)), challenge, rp, credential);
      }
    });

    test("rejects any change to the signed data, the signature, or the key", async () => {
      const device = new Authenticator(rp.origin, algorithm);
      const credential = await register(device);
      const good = JSON.parse(device.get(options));
      const verify = (response: object, key = credential) => verifyAssertion({ ...good, ...response }, challenge, rp, key);
      await verify({});
      await assert.rejects(verify({ signature: corrupt(good.signature, -1) }));
      await assert.rejects(verify({ authenticatorData: corrupt(good.authenticatorData, -1) }), /signature is not valid/);
      const spaced = JSON.stringify(JSON.parse(Buffer.from(good.clientDataJSON, "base64url").toString()), null, 1);
      await assert.rejects(verify({ clientDataJSON: Buffer.from(spaced).toString("base64url") }), /signature is not valid/);
      const other = await register(new Authenticator(rp.origin, algorithm));
      await assert.rejects(verify({}, { ...other, id: credential.id }), /signature is not valid/);
    });
  });
}

const bends: Array<[RegExp, (device: Authenticator) => void]> = [
  [/user was not present/, (d) => { d.userPresent = false; }],
  [/did not verify its user/, (d) => { d.userVerified = false; }],
  [/origin does not match/, (d) => { d.origin = "http://sign.example.test"; }],
  [/relying party does not match/, (d) => { d.rpId = "example.test"; }],
  [/embedded page/, (d) => { d.crossOrigin = true; }],
];
test("rejects responses outside the required profile", async () => {
  for (const [reason, bend] of bends) {
    const device = new Authenticator(rp.origin);
    const credential = await register(device);
    bend(device);
    await assert.rejects(verifyAssertion(JSON.parse(device.get(options)), challenge, rp, credential), reason);
    await assert.rejects(register(device), reason);
  }
});

test("keeps registration and signing responses apart", async () => {
  const device = new Authenticator(rp.origin);
  const credential = await register(device);
  const { signature } = JSON.parse(device.get(options));
  await assert.rejects(
    verifyAssertion({ ...JSON.parse(device.create(options)), signature }, challenge, rp, credential), /ceremony type/);
  await assert.rejects(verifyRegistration(JSON.parse(device.get(options)), challenge, rp), /ceremony type/);
});

test("enforces a growing counter, except for devices that report 0", async () => {
  const device = new Authenticator(rp.origin);
  const credential = await register(device);
  const verify = (stored: number, reported: number) => {
    device.counter = reported;
    return verifyAssertion(JSON.parse(device.get(options)), challenge, rp, { ...credential, counter: stored });
  };
  await verify(0, 0);
  assert.equal((await verify(4, 5)).counter, 5);
  for (const [stored, reported] of [[5, 5], [5, 4], [5, 0]]) {
    await assert.rejects(verify(stored, reported), /counter did not increase/);
  }
});

test("reports synced passkeys", async () => {
  const device = new Authenticator(rp.origin);
  device.synced = true;
  const { multiDevice, backedUp } = await register(device);
  assert.deepEqual({ multiDevice, backedUp }, { multiDevice: true, backedUp: true });
});

test("rejects malformed registrations", async () => {
  const good = JSON.parse(new Authenticator(rp.origin).create(options));
  const verify = (change: object) => verifyRegistration({ ...good, ...change }, challenge, rp);
  const data = fromBase64Url(good.authenticatorData);
  const encoded = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64url");
  await verify({});
  await assert.rejects(verify({ id: "AAAA" }), /credential ID does not match/);
  await assert.rejects(verify({ authenticatorData: encoded(data.slice(0, 36)) }), /malformed/);
  await assert.rejects(verify({ authenticatorData: encoded(data.slice(0, 40)) }), /credential data is missing/);
  await assert.rejects(verify({ authenticatorData: encoded(data.slice(0, -1)) }), /credential ID is malformed/);
  await assert.rejects(verify({ publicKeyAlgorithm: -8 }), /not supported/);
  await assert.rejects(verify({ publicKeyAlgorithm: RS256 }));
  await assert.rejects(verify({ publicKey: "AAAA" }));
  await assert.rejects(verify({ clientDataJSON: undefined }));
});

test("rejects malformed DER signatures without accepting or crashing", async () => {
  const device = new Authenticator(rp.origin);
  const credential = await register(device);
  const good = JSON.parse(device.get(options));
  const der = Buffer.from(good.signature, "base64url");
  const bad = [
    Buffer.from([0x30, 0x00]), der.subarray(0, 10), Buffer.concat([der, Buffer.from([0])]),
    Buffer.from([0x30, 0x06, 0x02, 0x01, 0x00, 0x02, 0x01, 0x00]), Buffer.alloc(72), Buffer.alloc(64, 1),
  ];
  for (const signature of bad) {
    await assert.rejects(verifyAssertion({ ...good, signature: signature.toString("base64url") }, challenge, rp, credential));
  }
});
