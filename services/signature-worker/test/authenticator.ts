import { constants, createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";

const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest();
const ES256 = -7, RS256 = -257;

/** Software platform authenticator. Fields can be bent to test rejections. */
export class Authenticator {
  readonly id = randomBytes(16);
  readonly algorithm: number;
  readonly #privateKey: KeyObject;
  readonly #spki: Buffer;
  origin: string;
  rpId: string;
  crossOrigin = false;
  userPresent = true;
  userVerified = true;
  synced = false;
  counter = 0;

  constructor(origin: string, algorithm = ES256) {
    this.origin = origin;
    this.rpId = new URL(origin).hostname;
    this.algorithm = algorithm;
    const { privateKey, publicKey } = algorithm === RS256
      ? generateKeyPairSync("rsa", { modulusLength: 2048 })
      : generateKeyPairSync("ec", { namedCurve: "P-256" });
    this.#privateKey = privateKey;
    this.#spki = publicKey.export({ type: "spki", format: "der" });
  }

  create(options: { challenge: string }): string {
    const credentialData = Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id]);
    return JSON.stringify({
      id: this.id.toString("base64url"),
      clientDataJSON: this.#clientData("webauthn.create", options.challenge).toString("base64url"),
      authenticatorData: Buffer.concat([this.#authenticatorData(0x40), credentialData]).toString("base64url"),
      publicKey: this.#spki.toString("base64url"),
      publicKeyAlgorithm: this.algorithm,
      transports: ["internal"],
    });
  }

  get(options: { challenge: string }): string {
    const clientData = this.#clientData("webauthn.get", options.challenge);
    const authenticatorData = this.#authenticatorData(0);
    const signature = sign("sha256", Buffer.concat([authenticatorData, sha256(clientData)]), {
      key: this.#privateKey, padding: constants.RSA_PKCS1_PADDING,
    });
    return JSON.stringify({
      id: this.id.toString("base64url"),
      clientDataJSON: clientData.toString("base64url"),
      authenticatorData: authenticatorData.toString("base64url"),
      signature: signature.toString("base64url"),
    });
  }

  #authenticatorData(extraFlags: number): Buffer {
    const counter = Buffer.alloc(4);
    counter.writeUInt32BE(this.counter);
    const flags = (this.userPresent ? 0x01 : 0) | (this.userVerified ? 0x04 : 0) | (this.synced ? 0x18 : 0) | extraFlags;
    return Buffer.concat([sha256(this.rpId), Buffer.from([flags]), counter]);
  }

  #clientData(type: string, challenge: string): Buffer {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: this.crossOrigin }));
  }
}
