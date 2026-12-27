/**
 * WebAuthn verification (W3C Web Authentication Level 3, sections 7.1 and 7.2)
 * for the one profile this service uses: no attestation, user verification
 * always required, ES256 or RS256 keys. Uses only Web Crypto.
 *
 * Without attestation nothing vouches for the key at registration, so the
 * browser's own getPublicKey() output is as trustworthy as the CBOR structure
 * it was read from. That is why no CBOR or COSE parser is needed here.
 */

type Bytes = Uint8Array<ArrayBuffer>;

export const ES256 = -7;
export const RS256 = -257;

export interface RelyingParty {
  origin: string;
  id: string;
}

export interface CredentialKey {
  algorithm: number;
  /** SubjectPublicKeyInfo, base64url. */
  publicKey: string;
}

/** What the browser page sends. All binary values are base64url. */
export interface RegistrationResponse {
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  publicKey: string;
  publicKeyAlgorithm: number;
  transports: string[];
}

export interface AssertionResponse {
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export interface AuthenticatorState {
  counter: number;
  /** The passkey can sync to other devices of its owner. */
  multiDevice: boolean;
  backedUp: boolean;
}

const FLAG = { userPresent: 0x01, userVerified: 0x04, backupEligible: 0x08, backedUp: 0x10, credentialData: 0x40 };
const HEADER_LENGTH = 37; // RP ID hash (32), flags (1), counter (4)
const AAGUID_LENGTH = 16;

export async function verifyRegistration(
  response: RegistrationResponse,
  challenge: Bytes,
  rp: RelyingParty
): Promise<AuthenticatorState & CredentialKey> {
  checkClientData(response.clientDataJSON, "webauthn.create", challenge, rp);
  const data = fromBase64Url(response.authenticatorData);
  const state = await checkAuthenticatorData(data, rp);

  const idStart = HEADER_LENGTH + AAGUID_LENGTH + 2;
  if (!(data[32] & FLAG.credentialData) || data.length < idStart) throw new Error("credential data is missing");
  const idLength = (data[idStart - 2] << 8) | data[idStart - 1];
  if (idLength < 1 || idLength > 1023 || data.length < idStart + idLength) throw new Error("credential ID is malformed");
  if (toBase64Url(data.slice(idStart, idStart + idLength)) !== response.id) throw new Error("credential ID does not match");

  const key = { algorithm: response.publicKeyAlgorithm, publicKey: response.publicKey };
  await importKey(key); // Rejects unsupported algorithms and malformed keys before they are stored.
  return { ...state, ...key };
}

export async function verifyAssertion(
  response: AssertionResponse,
  challenge: Bytes,
  rp: RelyingParty,
  credential: CredentialKey & { id: string; counter: number }
): Promise<AuthenticatorState> {
  if (response.id !== credential.id) throw new Error("credential ID does not match");
  checkClientData(response.clientDataJSON, "webauthn.get", challenge, rp);
  const data = fromBase64Url(response.authenticatorData);
  const state = await checkAuthenticatorData(data, rp);

  const clientDataHash = await sha256(fromBase64Url(response.clientDataJSON));
  const signed = new Uint8Array(data.length + clientDataHash.length);
  signed.set(data);
  signed.set(clientDataHash, data.length);
  const signature = fromBase64Url(response.signature);
  const valid = credential.algorithm === ES256
    ? await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await importKey(credential), derToRaw(signature), signed)
    : await crypto.subtle.verify("RSASSA-PKCS1-v1_5", await importKey(credential), signature, signed);
  if (!valid) throw new Error("signature is not valid");

  // Synced passkeys always report 0. Any other counter must grow, or the key may have been cloned.
  if ((state.counter > 0 || credential.counter > 0) && state.counter <= credential.counter) {
    throw new Error("signature counter did not increase");
  }
  return state;
}

export async function sha256(data: Bytes): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function fromBase64Url(value: string): Bytes {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("value is not base64url");
  return Uint8Array.from(atob(value.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

function checkClientData(encoded: string, type: string, challenge: Bytes, rp: RelyingParty): void {
  const clientData = JSON.parse(new TextDecoder().decode(fromBase64Url(encoded)));
  if (clientData?.type !== type) throw new Error("ceremony type does not match");
  if (clientData.challenge !== toBase64Url(challenge)) throw new Error("challenge does not match this session");
  if (clientData.origin !== rp.origin) throw new Error("origin does not match");
  if (clientData.crossOrigin === true) throw new Error("request came from an embedded page");
}

async function checkAuthenticatorData(data: Bytes, rp: RelyingParty): Promise<AuthenticatorState> {
  if (data.length < HEADER_LENGTH) throw new Error("authenticator data is malformed");
  const rpIdHash = await sha256(new TextEncoder().encode(rp.id));
  if (!rpIdHash.every((byte, i) => byte === data[i])) throw new Error("relying party does not match");
  const flags = data[32];
  if (!(flags & FLAG.userPresent)) throw new Error("user was not present");
  if (!(flags & FLAG.userVerified)) throw new Error("the device did not verify its user");
  const multiDevice = Boolean(flags & FLAG.backupEligible);
  const backedUp = Boolean(flags & FLAG.backedUp);
  if (backedUp && !multiDevice) throw new Error("backup flags are inconsistent");
  return { counter: new DataView(data.buffer).getUint32(33), multiDevice, backedUp };
}

function importKey({ algorithm, publicKey }: CredentialKey) {
  const spki = fromBase64Url(publicKey);
  switch (algorithm) {
    case ES256:
      return crypto.subtle.importKey("spki", spki, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    case RS256:
      return crypto.subtle.importKey("spki", spki, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    default:
      throw new Error("key algorithm is not supported");
  }
}

/** ECDSA P-256 signature from DER (SEQUENCE of two INTEGERs) to the 64-byte form that Web Crypto expects. */
function derToRaw(der: Bytes): Bytes {
  const raw = new Uint8Array(64);
  if (der[0] !== 0x30 || der[1] !== der.length - 2) throw new Error("signature is malformed");
  let offset = 2;
  for (const end of [32, 64]) {
    const length = der[offset + 1];
    const start = offset + 2;
    if (der[offset] !== 0x02 || !(length >= 1) || start + length > der.length) throw new Error("signature is malformed");
    // INTEGERs are signed: a leading zero byte keeps large values positive.
    const value = length > 1 && der[start] === 0 ? der.slice(start + 1, start + length) : der.slice(start, start + length);
    if (value.length > 32) throw new Error("signature is malformed");
    raw.set(value, end - value.length);
    offset = start + length;
  }
  if (offset !== der.length) throw new Error("signature is malformed");
  return raw;
}
