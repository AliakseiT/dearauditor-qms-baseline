import { SigningKey } from "./attestation.ts";
import {
  EvidenceReader,
  sha256Hex,
  type Attestation,
  type IssueComment,
  type RepositoryTrust,
  type SignatureRequest,
  type SignerProfile,
} from "./evidence.ts";
import { AttemptLimit, PAUSED_TEXT } from "./attempts.ts";
import { escapeHtml, renderFacts, renderMessage, type PageMessage } from "./html.ts";
import { PAGE_SCRIPT } from "./page-script.ts";
import { PasskeyService, type PasskeyEvidence, type PasskeyUser } from "./passkey.ts";
import type { PinStore } from "./pin-store.ts";
import { SetupCodes, type Enrolment } from "./setup-codes.ts";
import * as setupPages from "./setup-pages.ts";
import { EVENT_TEXTS, formatEvent, parseIssue, type SecurityEvent } from "./security-log.ts";

export interface Env {
  PUBLIC_BASE_URL: string;
  WORKER_VERSION?: string;
  DEFAULT_OAUTH_PROVIDER?: string;
  ALLOWED_OAUTH_PROVIDERS?: string;
  REPO_ALIASES_JSON?: string;
  QMS_AUTOMATION_BOT_LOGINS?: string;
  GITHUB_OAUTH_CLIENT_ID: string;
  GITHUB_OAUTH_CLIENT_SECRET: string;
  QMS_BOT_APP_ID?: string;
  QMS_BOT_APP_PRIVATE_KEY?: string;
  QMS_BOT_APP_INSTALLATION_ID?: string;
  SIGNATURE_STATE_SECRET: string;
  PIN_PEPPER: string;
  GITHUB_API_BASE_URL?: string;
  /** "true" offers passkeys next to the PIN. Off by default: enable after validation. */
  PASSKEY_ENABLED?: string;
  /** P-256 private key (PKCS#8 PEM) that signs attestations. Needed once the trust file of the repository lists a key. */
  ATTESTATION_SIGNING_KEY?: string;
  PIN_KV: PinStore;
}

/** A record and its signature request, as they are on GitHub at the time of the call. */
interface SigningRecord {
  token: string;
  title: string;
  comments: IssueComment[];
  request: SignatureRequest;
  reader: EvidenceReader;
  signingKey: SigningKey | null;
}

interface SignatureContext {
  repo: string;
  pr: string;
  record_type: string;
  hash: string;
  hash_scope: string;
  meaning: string;
  role: string;
  signer: string;
  required_signatures: string;
  signature_index: string;
  exp: string;
}

interface OAuthState {
  type: "oauth";
  provider: string;
  ctx: SignatureContext;
  iat: number;
  exp_state: number;
  nonce: string;
}

interface PinSessionState {
  type: "pin_session";
  record_title: string;
  full_name: string;
  ctx: SignatureContext;
  signer_login: string;
  signer_id: number;
  signer_job_title: string;
  request_comment_id: number;
  request_comment_url: string;
  auth_method: string;
  /** The record is signed in strict mode: only with a passkey, and never with a PIN. */
  strict: boolean;
  /** In strict mode: the setup code that was entered, which allows one passkey. */
  enrolment?: Enrolment;
  iat: number;
  exp_state: number;
  nonce: string;
}

/** A GitHub login for the passkey setup page of a repository in strict mode. */
interface SetupOAuthState {
  type: "setup_oauth";
  repo: string;
  exp_state: number;
  nonce: string;
}

interface SetupSessionState {
  type: "setup_session";
  repo: string;
  full_name: string;
  signer_login: string;
  signer_id: number;
  enrolment?: Enrolment;
  /** The setup code that the signer is about to create. */
  order?: setupPages.CodeOrder;
  exp_state: number;
  nonce: string;
}

type SessionState = OAuthState | PinSessionState | RepostSessionState | SetupOAuthState | SetupSessionState;

/** The confirmation that the signer gave, as it is recorded and shown. */
interface SignatureFactor {
  mode: string;
  authMethod: string;
  evidence: Record<string, unknown>;
  pinStatus: PinStatus | null;
}

interface RepostSessionState {
  type: "repost_session";
  full_name: string;
  ctx: SignatureContext;
  signer_login: string;
  attestation_id: string;
  iat: number;
  exp_state: number;
  nonce: string;
}

interface GithubUser {
  login: string;
  id: number;
  name?: string | null;
}

interface PinRecord {
  version: "2";
  github_user_id: number;
  github_login: string;
  pin_kdf: "PBKDF2-SHA256";
  pin_iterations: number;
  pin_salt_hex: string;
  pin_hash_hex: string;
  created_at_epoch: number;
  expires_at_epoch: number;
}

interface PinStatus {
  active: boolean;
  expiringSoon: boolean;
  expiresAtEpoch: number | null;
  createdAtEpoch: number | null;
  record: PinRecord | null;
  missingOrExpired: boolean;
}

interface ErrorPresentation {
  status: number;
  title: string;
  summary: string;
  nextSteps: string[];
  technicalDetails?: string;
}

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" };
const HTML_HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "cache-control": "no-store",
  "referrer-policy": "same-origin",
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
};
const CONTENT_SECURITY_POLICY =
  "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'";
const PIN_TTL_SECONDS = 5184000; // 60 days
const PIN_WARNING_SECONDS = 7 * 24 * 60 * 60; // 7 days
// Cloudflare Workers Web Crypto rejects PBKDF2 iteration counts above 100000.
const PIN_KDF_ITERATIONS = 100000;
const PIN_SALT_BYTES = 16;
const DEFAULT_REPO_ALIASES = {
  "aliakseit/qms-lite": "AliakseiT/dearauditor-qms-baseline",
} as const;
const PIN_EXPLANATION_TEXT =
  "Your 6-digit PIN confirms each signature: that you are present and mean to sign this record. Choose one that only you know, and never share it.";
const PROJECT_REPO_URL = "https://github.com/AliakseiT/dearauditor-qms-baseline";
const githubInstallationTokenCache = new Map<string, { token: string; expiresAtEpoch: number }>();
const githubCanonicalRepoCache = new Map<string, string>();

export default { fetch: handleRequest };

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  const workerVersion = resolveWorkerVersion(env);
  try {
    const url = new URL(request.url);
    const path = url.pathname;

    // Cloud Run reserves paths ending in "z", so /health is the portable name.
    if (path === "/healthz" || path === "/health") {
      return json({ ok: true, service: "signature-worker", version: workerVersion });
    }
    if (path === "/.well-known/signature-keys.json" && request.method === "GET") {
      const key = await loadSigningKey(env);
      return json({ keys: key ? [{ kid: key.kid, public_key_pem: key.public_key_pem }] : [] });
    }
    if (path === "/assets/page.js") {
      return new Response(PAGE_SCRIPT, {
        headers: { "content-type": "text/javascript; charset=utf-8", "cache-control": "no-cache", "x-content-type-options": "nosniff" },
      });
    }
    if (path === "/") {
      return html(renderLandingPage(env.PUBLIC_BASE_URL || url.origin, workerVersion), 200);
    }
    if (path === "/sign" && request.method === "GET") {
      if (!hasLegacySignedContextParams(url.searchParams) && !hasRequestLocatorParams(url.searchParams)) {
        return html(renderLandingPage(env.PUBLIC_BASE_URL || url.origin, workerVersion), 200);
      }
      return await handleSignPage(request, env);
    }
    if (path === "/auth/start" && request.method === "POST") {
      return await handleAuthStart(request, env);
    }
    if (path === "/auth/callback" && request.method === "GET") {
      return await handleAuthCallback(request, env);
    }
    if (path === "/pin/complete" && request.method === "POST") {
      return await handlePinComplete(request, env);
    }
    if (path === "/pin/setup" && request.method === "POST") {
      return await handlePinSetup(request, env);
    }
    if (path === "/passkey/complete" && request.method === "POST") {
      return await handlePasskeyComplete(request, env);
    }
    if (path === "/passkey/enrol" && request.method === "POST") {
      return await handlePasskeyEnrol(request, env);
    }
    if (path === "/passkey/remove" && request.method === "POST") {
      return await handlePasskeyRemove(request, env);
    }
    if (path === "/setup" && request.method === "GET") {
      return await handleSetupPage(request, env);
    }
    if (path === "/setup/start" && request.method === "POST") {
      return await handleSetupStart(request, env);
    }
    if (path === "/setup/code" && request.method === "POST") {
      return await handleSetupCode(request, env);
    }
    if (path === "/setup/order" && request.method === "POST") {
      return await handleSetupOrder(request, env);
    }
    if (path === "/setup/issue" && request.method === "POST") {
      return await handleSetupIssue(request, env);
    }
    if (path === "/attestation/repost" && request.method === "POST") {
      return await handleAttestationRepost(request, env);
    }
    if (path === "/api/pin/status" && request.method === "POST") {
      return await handlePinStatusApi(request, env);
    }

    return renderErrorResponse("Unknown route.", workerVersion);
  } catch (error) {
    return renderErrorResponse(error, workerVersion);
  }
}

async function handleSignPage(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);

  const url = new URL(request.url);
  const provider = resolveProvider(
    (url.searchParams.get("provider") || env.DEFAULT_OAUTH_PROVIDER || "github").toLowerCase(),
    env
  );

  if (hasLegacySignedContextParams(url.searchParams)) {
    throw new Error("Legacy signing link expired. A new signature request is required.");
  }
  const locator = parseRequestLocatorFromParams(url.searchParams);
  const { context, title } = await resolveCurrentContextForSigner(locator.repo, locator.pr, locator.signer, locator.role, env);

  return html(
    renderSignPage(context, title, provider, env.PUBLIC_BASE_URL, resolveWorkerVersion(env)),
    200,
    "'self' https:"
  );
}

async function handleAuthStart(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();

  const provider = resolveProvider(
    String(form.get("provider") || env.DEFAULT_OAUTH_PROVIDER || "github").toLowerCase(),
    env
  );

  if (hasLegacySignedContextFormData(form)) {
    throw new Error("Legacy signing link expired. A new signature request is required.");
  }
  const locator = requestLocatorFromFormData(form);
  const { context } = await resolveCurrentContextForSigner(locator.repo, locator.pr, locator.signer, locator.role, env);

  const state: OAuthState = {
    type: "oauth",
    provider,
    ctx: context,
    iat: nowEpoch(),
    exp_state: nowEpoch() + 10 * 60,
    nonce: randomHex(12),
  };
  const stateToken = await signToken(state, env.SIGNATURE_STATE_SECRET);

  if (provider === "github") return redirectToGithub(stateToken, env);

  throw new Error(`Provider '${provider}' is not implemented.`);
}

function redirectToGithub(stateToken: string, env: Env): Response {
  const redirect = new URL("https://github.com/login/oauth/authorize");
  redirect.searchParams.set("client_id", env.GITHUB_OAUTH_CLIENT_ID);
  redirect.searchParams.set("redirect_uri", `${stripTrailingSlash(env.PUBLIC_BASE_URL)}/auth/callback`);
  redirect.searchParams.set("state", stateToken);
  redirect.searchParams.set("allow_signup", "false");
  return Response.redirect(redirect.toString(), 302);
}

async function handleAuthCallback(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);

  const url = new URL(request.url);
  const code = (url.searchParams.get("code") || "").trim();
  const stateToken = (url.searchParams.get("state") || "").trim();
  const apiMode = url.searchParams.get("format") === "json";
  if (!code || !stateToken) {
    throw new Error("Missing OAuth callback parameters.");
  }

  const state = (await verifyToken(stateToken, env.SIGNATURE_STATE_SECRET)) as OAuthState | SetupOAuthState;
  if (state.type !== "oauth" && state.type !== "setup_oauth") {
    throw new Error("Invalid OAuth state payload.");
  }
  if (state.exp_state < nowEpoch()) {
    throw new Error("Sign session expired. Open your PR signing link again.");
  }
  if (state.type === "setup_oauth") return openSetupSession(state, code, env);
  if (state.provider !== "github") {
    throw new Error(`Provider '${state.provider}' is not implemented.`);
  }

  const userToken = await exchangeGithubCode(code, env);
  const user = await githubGet<GithubUser>("/user", userToken, env);
  const signerLogin = String(user.login || "").toLowerCase();
  if (!signerLogin) {
    throw new Error("Unable to resolve GitHub user login.");
  }

  if (signerLogin !== state.ctx.signer.toLowerCase()) {
    throw new Error(
      `This link is assigned to @${state.ctx.signer}. You are signed in as @${signerLogin}.`
    );
  }

  const record = await loadRecord(state.ctx.repo, state.ctx.pr, env);
  validateRequestAgainstContext(record.request, state.ctx);
  const signer = await requireRegisteredSigner(env, record, state.ctx, signerLogin, Number(user.id || 0));
  const registryFullName = signer.fullName;

  const duplicate = await findSignature(record, state.ctx, signerLogin);
  if (duplicate) {
    const repostToken = await signToken(buildRepostSessionState(state.ctx, signerLogin, registryFullName, duplicate.attestation_id), env.SIGNATURE_STATE_SECRET);
    if (apiMode || wantsJson(request)) {
      return json({
        ok: true,
        already_signed: true,
        attestation_id: duplicate.attestation_id,
        repost_available: true,
        repost_session_token: repostToken,
      });
    }
    return html(renderSuccessPage({
      repo: state.ctx.repo,
      pr: state.ctx.pr,
      recordType: state.ctx.record_type,
      hashScope: state.ctx.hash_scope,
      hash: state.ctx.hash,
      meaning: state.ctx.meaning,
      role: state.ctx.role,
      signer: signerLogin,
      signerFullName: registryFullName,
      timestamp: new Date().toISOString(),
      attestationId: duplicate.attestation_id,
      alreadySigned: true,
      statusMessage: "This signature is already on record. If you need to retrigger downstream automation, you can re-post the existing attestation without creating a new signature.",
      pinExpiringSoon: false,
      repostToken,
      workerVersion: resolveWorkerVersion(env),
    }), 200);
  }

  const sessionState: PinSessionState = {
    type: "pin_session",
    record_title: record.title,
    full_name: registryFullName,
    ctx: state.ctx,
    signer_login: signerLogin,
    signer_id: Number(user.id || 0),
    signer_job_title: signer.jobTitle,
    request_comment_id: record.request.commentId,
    request_comment_url: record.request.commentUrl,
    auth_method: "GitHub OAuth App (identity) + QMS PIN",
    strict: record.reader.isStrictAt(Date.now()),
    iat: nowEpoch(),
    exp_state: nowEpoch() + 10 * 60,
    nonce: randomHex(12),
  };
  const sessionToken = await signToken(sessionState, env.SIGNATURE_STATE_SECRET);

  if (sessionState.strict && (apiMode || wantsJson(request))) {
    return json({
      ok: true,
      strict_mode: true,
      requires_setup_code: (await passkeyService(env, sessionState)!.count(passkeyUser(sessionState))) === 0,
      session_token: sessionToken,
    });
  }
  if (apiMode || wantsJson(request)) {
    const pinStatus = await getPinStatus(env, sessionState.signer_id, signerLogin);
    return json({
      ok: true,
      requires_pin_setup: !pinStatus.active,
      pin_missing_or_expired: pinStatus.missingOrExpired,
      pin_expiring_soon: pinStatus.expiringSoon,
      pin_expires_at_epoch: pinStatus.expiresAtEpoch,
      pin_policy: {
        ttl_seconds: PIN_TTL_SECONDS,
        warning_window_seconds: PIN_WARNING_SECONDS,
      },
      qms_pin_explanation: PIN_EXPLANATION_TEXT,
      session_token: sessionToken,
    });
  }

  return signingPage(env, sessionState, sessionToken);
}

interface SigningPageOptions extends PageMessage {
  /** Asks for a new PIN although there is one. */
  setPin?: boolean;
}

/**
 * The page after GitHub login. PIN and passkey are independent: either one
 * confirms the signature, and either one can be set up here.
 */
async function signingPage(env: Env, session: PinSessionState, sessionToken: string, options: SigningPageOptions = {}): Promise<Response> {
  if (session.strict) return strictSigningPage(env, session, sessionToken, options);
  const user = passkeyUser(session);
  const pinStatus = await getPinStatus(env, session.signer_id, session.signer_login);
  const passkeys = passkeyService(env, session);
  const passkeyCount = passkeys ? await passkeys.count(user) : 0;
  const signingOptions = passkeys && passkeyCount > 0 ? await passkeys.signingOptions(user, signingStatement(session)) : null;
  const passkeyPanel = passkeys
    ? renderPasskeyPanel(await passkeys.enrolmentOptions(user, session.full_name, sessionToken), passkeyCount, sessionToken)
    : "";
  const version = resolveWorkerVersion(env);
  const message = renderMessage(options);
  const content = (pinStatus.active || signingOptions) && !options.setPin
    ? renderConfirmPage(session, sessionToken, pinStatus, signingOptions, passkeyPanel, message, version)
    : renderPinSetupPage(session, sessionToken, version, options.setPin ? "" : passkeyPanel, message);
  return html(content, options.problem ? 400 : 200);
}

async function handlePinComplete(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();

  const sessionToken = String(form.get("session_token") || "").trim();
  const mode = String(form.get("mode") || "verify").trim().toLowerCase();
  const pin = String(form.get("pin") || "").trim();
  const pinConfirm = String(form.get("pin_confirm") || "").trim();

  const session = await readPinSession(sessionToken, env);
  if (session.strict) return signingPage(env, session, sessionToken, { problem: "This repository accepts signatures only with a passkey." });

  const pinStatusBefore = await getPinStatus(env, session.signer_id, session.signer_login);
  const isSetup = !pinStatusBefore.record || mode === "setup";
  // The signer stays on the page and can correct the entry.
  const askAgain = (problem: string): Promise<Response> | Response => {
    if (wantsJsonResponse(request, form)) return json({ ok: false, error: problem }, 400);
    return signingPage(env, session, sessionToken, { problem, setPin: isSetup });
  };
  const attempts = new AttemptLimit(env.PIN_KV, "pin", session.signer_id);
  let pinSetAtEpoch: number;

  if ((await attempts.left()) === 0) return askAgain(PAUSED_TEXT);
  if (!/^\d{6}$/.test(pin)) return askAgain("The PIN must have exactly 6 digits.");

  if (!pinStatusBefore.record || mode === "setup") {
    if (pin !== pinConfirm) return askAgain("The two PINs are not the same. Enter them again.");
    pinSetAtEpoch = await writePinRecord(env, session.signer_id, session.signer_login, pin);
    await reportEvent(env, subjectOf(session), "pin_set");
  } else {
    const inputHash = await pbkdf2Sha256Hex(
      pinMaterial(pin, env.PIN_PEPPER),
      pinStatusBefore.record.pin_salt_hex,
      pinStatusBefore.record.pin_iterations
    );
    if (!timingSafeEqual(inputHash, pinStatusBefore.record.pin_hash_hex)) {
      const left = await attempts.fail();
      await reportEvent(env, subjectOf(session), left > 0 ? "pin_failed" : "pin_paused");
      return askAgain(left > 0 ? `Wrong PIN. ${left} ${left === 1 ? "try" : "tries"} left.` : PAUSED_TEXT);
    }
    await attempts.reset();
    pinSetAtEpoch = pinStatusBefore.record.created_at_epoch;
  }

  const pinStatusAfter = await getPinStatus(env, session.signer_id, session.signer_login);
  return recordSignature(request, form, env, session, {
    mode: "cloudflare_worker_github_oauth_pin",
    authMethod: session.auth_method,
    evidence: {
      pin_verified: true,
      pin_set_at: new Date(pinSetAtEpoch * 1000).toISOString(),
      pin_expiring_soon: pinStatusAfter.expiringSoon,
    },
    pinStatus: pinStatusAfter,
  });
}

async function handlePasskeyComplete(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const sessionToken = String(form.get("session_token") || "").trim();
  const session = await readPinSession(sessionToken, env);
  const passkeys = requirePasskeyService(env, session);
  let passkey: PasskeyEvidence;
  try {
    passkey = await passkeys.verifySigning(passkeyUser(session), signingStatement(session), String(form.get("credential") || ""));
  } catch (error) {
    await reportEvent(env, subjectOf(session), "passkey_failed");
    return signingPage(env, session, sessionToken, { problem: `${errorText(error)} Nothing was signed. Try again.` });
  }
  return recordSignature(request, form, env, session, {
    mode: "signature_service_github_oauth_passkey",
    authMethod: "GitHub OAuth App (identity) + QMS passkey (WebAuthn, device user verification)",
    evidence: { pin_verified: false, passkey },
    pinStatus: null,
  });
}

async function handlePasskeyEnrol(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const sessionToken = String(form.get("session_token") || "").trim();
  const session = await readPersonSession(sessionToken, env);
  const passkeys = requirePasskeyService(env, session);
  const { enrolment } = session;
  const useCode = enrolment && (() => setupCodes(env, session).use(session.signer_id, enrolment));
  try {
    await passkeys.enrol(passkeyUser(session), sessionToken, String(form.get("credential") || ""), enrolment, useCode);
  } catch (error) {
    return personPage(env, session, sessionToken, { problem: `${errorText(error)} Try again.` });
  }
  await reportEvent(env, subjectOf(session), "passkey_added", enrolment?.issued_by);
  const { enrolment: _used, ...rest } = session;
  const nextToken = enrolment ? await signToken(rest, env.SIGNATURE_STATE_SECRET) : sessionToken;
  const notice = session.type === "pin_session" ? "Passkey added. Nothing is signed yet: confirm below to sign." : "Passkey added. You can sign with it now.";
  return personPage(env, enrolment ? rest : session, nextToken, { notice });
}

async function handlePasskeyRemove(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const sessionToken = String(form.get("session_token") || "").trim();
  const session = await readPinSession(sessionToken, env);
  if (session.strict) throw new Error("Unknown route.");
  await requirePasskeyService(env, session).removeAll(passkeyUser(session));
  await reportEvent(env, subjectOf(session), "passkeys_removed");
  return signingPage(env, session, sessionToken, { notice: "Your passkeys were removed. You can also delete them in your device's password settings." });
}

type PersonSession = PinSessionState | SetupSessionState;

/** The passkeys that count for a session. Strict mode always has them, and keeps them apart from the others. */
function passkeyService(env: Env, session: PersonSession): PasskeyService | null {
  if (isStrict(session)) return new PasskeyService(env.PIN_KV, env.PUBLIC_BASE_URL, subjectOf(session).repo);
  const enabled = String(env.PASSKEY_ENABLED || "").trim().toLowerCase() === "true";
  return enabled ? new PasskeyService(env.PIN_KV, env.PUBLIC_BASE_URL) : null;
}

function isStrict(session: PersonSession): boolean {
  return session.type === "setup_session" || session.strict;
}

function requirePasskeyService(env: Env, session: PersonSession): PasskeyService {
  const service = passkeyService(env, session);
  if (!service) throw new Error("Unknown route.");
  return service;
}

function passkeyUser(session: PersonSession): PasskeyUser {
  return { id: session.signer_id, login: session.signer_login };
}

/** What the signer confirms. A passkey signs the hash of this text, so it is part of the evidence. */
function signingStatement(session: PinSessionState): string {
  return JSON.stringify({
    type: "qms-signature-statement",
    version: 1,
    repository: session.ctx.repo,
    record_type: session.ctx.record_type,
    record_number: Number.parseInt(session.ctx.pr, 10),
    target_hash: session.ctx.hash,
    target_hash_scope: session.ctx.hash_scope,
    meaning_of_signature: session.ctx.meaning,
    signer_role: session.ctx.role,
    user_id: session.signer_login,
    actor_id: session.signer_id,
    nonce: session.nonce,
  });
}

/** A signer who logged in, to sign or on the setup page. */
async function readPersonSession(sessionToken: string, env: Env): Promise<PersonSession> {
  const setup = sessionToken ? await verifyToken(sessionToken, env.SIGNATURE_STATE_SECRET) : null;
  return setup?.type === "setup_session" ? readSetupSession(sessionToken, env) : readPinSession(sessionToken, env);
}

/** The page that a signer came from, with a message. */
function personPage(env: Env, session: PersonSession, sessionToken: string, message: PageMessage): Promise<Response> {
  return session.type === "pin_session" ? signingPage(env, session, sessionToken, message) : setupPage(env, session, sessionToken, message);
}

async function readPinSession(sessionToken: string, env: Env): Promise<PinSessionState> {
  if (!sessionToken) {
    throw new Error("Missing signature PIN session token.");
  }
  const session = (await verifyToken(sessionToken, env.SIGNATURE_STATE_SECRET)) as PinSessionState;
  if (session.type !== "pin_session") {
    throw new Error("Invalid PIN session token.");
  }
  if (session.exp_state < nowEpoch()) {
    throw new Error("PIN session expired. Restart signing from the latest record link.");
  }
  return session;
}

/**
 * Posts the attestation for a confirmed signer, or reports the one already on
 * record. The session can be some minutes old, so the request, the record, and
 * the registry entry of the signer are read again.
 */
async function recordSignature(
  request: Request,
  form: FormData,
  env: Env,
  session: PinSessionState,
  factor: SignatureFactor
): Promise<Response> {
  const { pinStatus } = factor;
  const record = await loadRecord(session.ctx.repo, session.ctx.pr, env);
  validateRequestAgainstContext(record.request, session.ctx);
  await requireRegisteredSigner(env, record, session.ctx, session.signer_login, session.signer_id);
  if (session.strict !== record.reader.isStrictAt(Date.now())) {
    throw new Error("Sign session expired: strict mode changed. Open your signing link again.");
  }
  const duplicate = await findSignature(record, session.ctx, session.signer_login);
  let attestationId = duplicate?.attestation_id || "";
  let timestamp = new Date().toISOString();
  let alreadySigned = Boolean(duplicate);
  const repostToken = duplicate
    ? await signToken(buildRepostSessionState(session.ctx, session.signer_login, session.full_name, duplicate.attestation_id), env.SIGNATURE_STATE_SECRET)
    : "";

  if (!duplicate) {
    const attestation = {
      version: "PART11-CF-WORKER-V3",
      service_version: resolveWorkerVersion(env),
      mode: factor.mode,
      policy: session.strict ? "strict" : "standard",
      repository: session.ctx.repo,
      record_type: session.ctx.record_type,
      record_number: Number.parseInt(session.ctx.pr, 10),
      pr_number: Number.parseInt(session.ctx.pr, 10),
      target_hash: session.ctx.hash,
      target_hash_scope: session.ctx.hash_scope,
      meaning_of_signature: session.ctx.meaning,
      signer_role: session.ctx.role,
      signer_full_name: session.full_name,
      signer_job_title: session.signer_job_title || "",
      user_id: session.signer_login,
      actor_id: Number(session.signer_id || 0),
      timestamp,
      attestation_id: randomHex(16),
      required_signatures: Number.parseInt(session.ctx.required_signatures, 10),
      signature_index: Number.parseInt(session.ctx.signature_index, 10),
      request_comment_id: session.request_comment_id,
      request_comment_url: session.request_comment_url,
      auth_method: factor.authMethod,
      ...factor.evidence,
      linked_to_record: {
        type: session.ctx.record_type,
        number: Number.parseInt(session.ctx.pr, 10),
        repo: session.ctx.repo,
        hash: session.ctx.hash,
      },
    };
    attestationId = attestation.attestation_id;

    const payload = JSON.stringify(attestation, null, 2);
    const body = [
      "<!-- SIGNATURE_ATTESTATION_V1 -->",
      "```json",
      payload,
      "```",
      ...(record.signingKey ? ["<!-- SIGNATURE_JWS_V1", await record.signingKey.sign(payload), "-->"] : []),
    ].join("\n");

    await githubPost(
      `/repos/${session.ctx.repo}/issues/${session.ctx.pr}/comments`,
      record.token,
      { body },
      env
    );
  }

  if (wantsJsonResponse(request, form)) {
    return json({
      ok: true,
      already_signed: alreadySigned,
      attestation_id: attestationId,
      repost_available: alreadySigned,
      repost_session_token: repostToken || undefined,
      ...(pinStatus && {
        pin_expiring_soon: pinStatus.expiringSoon,
        pin_expires_at_epoch: pinStatus.expiresAtEpoch,
        pin_policy: {
          ttl_seconds: PIN_TTL_SECONDS,
          warning_window_seconds: PIN_WARNING_SECONDS,
        },
      }),
      record_type: session.ctx.record_type,
      record_number: Number.parseInt(session.ctx.pr, 10),
      pr_number: Number.parseInt(session.ctx.pr, 10),
      repository: session.ctx.repo,
      signer: session.signer_login,
      timestamp,
    });
  }

  return html(renderSuccessPage({
    repo: session.ctx.repo,
    pr: session.ctx.pr,
    recordType: session.ctx.record_type,
    hashScope: session.ctx.hash_scope,
    hash: session.ctx.hash,
    meaning: session.ctx.meaning,
    role: session.ctx.role,
    signer: session.signer_login,
    signerFullName: session.full_name,
    timestamp,
    attestationId,
    alreadySigned,
    statusMessage: alreadySigned
      ? "This signature is already on record. If you need to retrigger downstream automation, you can re-post the existing attestation without creating a new signature."
      : "",
    pinExpiringSoon: Boolean(pinStatus?.expiringSoon),
    repostToken: repostToken || undefined,
    workerVersion: resolveWorkerVersion(env),
  }), 200);
}

async function handlePinSetup(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const sessionToken = String(form.get("session_token") || "").trim();
  const session = await readPinSession(sessionToken, env);
  if (session.strict) throw new Error("Unknown route.");
  return signingPage(env, session, sessionToken, { setPin: true });
}

async function handleAttestationRepost(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const repostToken = String(form.get("repost_token") || "").trim();
  if (!repostToken) {
    throw new Error("Missing attestation repost session token.");
  }

  const session = (await verifyToken(repostToken, env.SIGNATURE_STATE_SECRET)) as RepostSessionState;
  if (session.type !== "repost_session") {
    throw new Error("Invalid attestation repost session token.");
  }
  if (session.exp_state < nowEpoch()) {
    throw new Error("Attestation repost session expired. Restart from the latest record link.");
  }

  const record = await loadRecord(session.ctx.repo, session.ctx.pr, env);
  validateRequestAgainstContext(record.request, session.ctx);

  const existing = await findSignature(record, session.ctx, session.signer_login);
  if (!existing) {
    throw new Error("Existing attestation not found. Restart signing from the latest record link.");
  }
  if (existing.attestation_id !== session.attestation_id) {
    throw new Error("Attestation repost target changed. Restart signing from the latest record link.");
  }

  await githubPost(
    `/repos/${session.ctx.repo}/issues/${session.ctx.pr}/comments`,
    record.token,
    { body: existing.comment_body },
    env
  );

  const freshRepostToken = await signToken(
    buildRepostSessionState(session.ctx, session.signer_login, session.full_name, existing.attestation_id),
    env.SIGNATURE_STATE_SECRET
  );

  return html(renderSuccessPage({
    repo: session.ctx.repo,
    pr: session.ctx.pr,
    recordType: session.ctx.record_type,
    hashScope: session.ctx.hash_scope,
    hash: session.ctx.hash,
    meaning: session.ctx.meaning,
    role: session.ctx.role,
    signer: session.signer_login,
    signerFullName: session.full_name,
    timestamp: new Date().toISOString(),
    attestationId: existing.attestation_id,
    alreadySigned: true,
    statusMessage: "The existing attestation was re-posted to retrigger downstream automation. No new signature was created.",
    pinExpiringSoon: false,
    repostToken: freshRepostToken,
    workerVersion: resolveWorkerVersion(env),
  }), 200);
}

async function handlePinStatusApi(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const contentType = request.headers.get("content-type") || "";
  let sessionToken = "";

  if (contentType.includes("application/json")) {
    const body = (await request.json()) as { session_token?: string };
    sessionToken = String(body.session_token || "").trim();
  } else {
    const form = await request.formData();
    sessionToken = String(form.get("session_token") || "").trim();
  }

  if (!sessionToken) {
    return json({ ok: false, error: "missing_session_token" }, 400);
  }

  const session = (await verifyToken(sessionToken, env.SIGNATURE_STATE_SECRET)) as PinSessionState;
  if (session.type !== "pin_session" || session.strict) {
    return json({ ok: false, error: "invalid_session_token" }, 400);
  }

  const pinStatus = await getPinStatus(env, session.signer_id, session.signer_login);
  return json({
    ok: true,
    requires_pin_setup: !pinStatus.active,
    pin_missing_or_expired: pinStatus.missingOrExpired,
    pin_expiring_soon: pinStatus.expiringSoon,
    pin_expires_at_epoch: pinStatus.expiresAtEpoch,
    pin_policy: {
      ttl_seconds: PIN_TTL_SECONDS,
      warning_window_seconds: PIN_WARNING_SECONDS,
    },
    qms_pin_explanation: PIN_EXPLANATION_TEXT,
  });
}

export function assertBaseConfig(env: Env): void {
  const required = [
    "PUBLIC_BASE_URL",
    "GITHUB_OAUTH_CLIENT_ID",
    "GITHUB_OAUTH_CLIENT_SECRET",
    "SIGNATURE_STATE_SECRET",
    "PIN_PEPPER",
  ] as const;
  for (const key of required) {
    const value = String(env[key] || "").trim();
    if (!value) {
      throw new Error(`Missing required configuration: ${key}`);
    }
  }
  const hasAppConfig = Boolean(resolveBotAppId(env) && resolveBotAppPrivateKey(env));
  if (!hasAppConfig) {
    throw new Error("Missing required repository access configuration: QMS_BOT_APP_ID and QMS_BOT_APP_PRIVATE_KEY.");
  }
  if (!env.PIN_KV) {
    throw new Error("Missing required KV binding: PIN_KV");
  }
}

function resolveProvider(provider: string, env: Env): string {
  const allowed = String(env.ALLOWED_OAUTH_PROVIDERS || "github")
    .split(",")
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (!allowed.includes(provider)) {
    throw new Error(`OAuth provider '${provider}' is not allowed.`);
  }
  return provider;
}

function buildRepostSessionState(
  ctx: SignatureContext,
  signerLogin: string,
  fullName: string,
  attestationId: string
): RepostSessionState {
  return {
    type: "repost_session",
    full_name: fullName,
    ctx,
    signer_login: signerLogin,
    attestation_id: attestationId,
    iat: nowEpoch(),
    exp_state: nowEpoch() + 10 * 60,
    nonce: randomHex(12),
  };
}

async function signToken(payload: SessionState, secret: string): Promise<string> {
  const encoded = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signature = await hmacHexAsync(encoded, secret);
  return `${encoded}.${signature}`;
}

async function verifyToken(token: string, secret: string): Promise<SessionState> {
  const parts = token.split(".");
  if (parts.length !== 2) throw new Error("Invalid token.");
  const [encoded, sig] = parts;
  const expected = await hmacHexAsync(encoded, secret);
  if (!timingSafeEqual(expected, sig.toLowerCase())) {
    throw new Error("Invalid token signature.");
  }
  let bytes: Uint8Array;
  try {
    bytes = base64UrlDecode(encoded);
  } catch {
    throw new Error("Invalid token encoding.");
  }
  let parsed: SessionState;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes)) as SessionState;
  } catch {
    throw new Error("Invalid token payload.");
  }
  if (!parsed || typeof parsed !== "object" || !("type" in parsed)) {
    throw new Error("Invalid token payload.");
  }
  return parsed;
}

async function exchangeGithubCode(code: string, env: Env): Promise<string> {
  const res = await fetch("https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: {
      Accept: "application/json",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      client_id: env.GITHUB_OAUTH_CLIENT_ID,
      client_secret: env.GITHUB_OAUTH_CLIENT_SECRET,
      code,
      redirect_uri: `${stripTrailingSlash(env.PUBLIC_BASE_URL)}/auth/callback`,
    }),
  });

  const payload = (await res.json()) as { access_token?: string; error?: string; error_description?: string };
  if (!res.ok || !payload.access_token) {
    throw new Error(
      `GitHub OAuth exchange failed: ${payload.error || res.statusText}${
        payload.error_description ? ` (${payload.error_description})` : ""
      }`
    );
  }
  return payload.access_token;
}

function validateRequestAgainstContext(meta: SignatureRequest, ctx: SignatureContext): void {
  if (meta.hash !== ctx.hash) {
    const expected = `${ctx.hash.slice(0, 12)}...`;
    const actual = `${meta.hash.slice(0, 12)}...`;
    const requestUrl = meta.commentUrl ? ` Open latest signature request: ${meta.commentUrl}` : "";
    throw new Error(
      `Signing link is stale (hash mismatch). Link hash ${expected} does not match current request hash ${actual}.${requestUrl}`
    );
  }
  if (meta.meaning !== ctx.meaning) {
    throw new Error("Meaning-of-signature mismatch with latest request comment.");
  }
  const roleLower = ctx.role.toLowerCase();
  if (meta.roles.length > 0 && !meta.roles.map((x) => x.toLowerCase()).includes(roleLower)) {
    throw new Error(`Role '${ctx.role}' is not allowed in current request.`);
  }
  const signerLower = ctx.signer.toLowerCase();
  const signerRequest = meta.signerRequests.find((x) => x.signer === signerLower);
  if (meta.signerRequests.length > 0 && !signerRequest) {
    throw new Error(`Signer @${ctx.signer} is not assigned a signature slot in the current request.`);
  }
  if (signerRequest && signerRequest.role && signerRequest.role.toLowerCase() !== roleLower) {
    throw new Error(`Role '${ctx.role}' does not match the current request slot for @${ctx.signer}.`);
  }
  if (meta.eligibleSigners.length > 0 && !meta.eligibleSigners.includes(signerLower)) {
    throw new Error(`Signer @${ctx.signer} is not eligible for this request.`);
  }
}

async function resolveCurrentContextForSigner(
  repo: string,
  pr: string,
  signer: string,
  requestedRole: string,
  env: Env
): Promise<{ context: SignatureContext; title: string }> {
  const normalizedRepo = await resolveCanonicalRepo(repo.trim(), env);
  const normalizedPr = pr.trim();
  const normalizedSigner = signer.trim().toLowerCase();
  const normalizedRequestedRole = requestedRole.trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalizedRepo)) throw new Error("Invalid repository.");
  if (!/^\d+$/.test(normalizedPr)) throw new Error("Invalid PR number.");
  if (!/^[A-Za-z0-9-]+$/.test(normalizedSigner)) throw new Error("Invalid signer login.");

  const { request: requestMeta, title } = await loadRecord(normalizedRepo, normalizedPr, env);
  const signerRequestsForSigner = requestMeta.signerRequests.filter((entry) => entry.signer === normalizedSigner);
  const signerRequest = normalizedRequestedRole
    ? signerRequestsForSigner.find((entry) => entry.role.toLowerCase() === normalizedRequestedRole.toLowerCase())
    : signerRequestsForSigner[0];
  if (normalizedRequestedRole && signerRequestsForSigner.length > 0 && !signerRequest) {
    throw new Error(`Role '${normalizedRequestedRole}' is not assigned to @${normalizedSigner} in the latest request comment.`);
  }
  const role = String(
    signerRequest?.role ||
    normalizedRequestedRole ||
    (requestMeta.roles.length === 1 ? requestMeta.roles[0] : "")
  ).trim();
  if (!role) {
    throw new Error(`Unable to resolve signer role for @${normalizedSigner} from the latest request comment.`);
  }

  const context: SignatureContext = {
    repo: normalizedRepo,
    pr: normalizedPr,
    record_type: requestMeta.recordType,
    hash: requestMeta.hash,
    hash_scope: requestMeta.hashScope,
    meaning: requestMeta.meaning,
    role,
    signer: normalizedSigner,
    required_signatures: requestMeta.requiredSignatures,
    signature_index: String(signerRequest?.signature_index || "1"),
    exp: "",
  };
  validateRequestAgainstContext(requestMeta, context);
  return { context, title };
}

/** Reads a record, and refuses it unless the request fits what the record is now. */
async function loadRecord(repo: string, pr: string, env: Env): Promise<SigningRecord> {
  const token = await resolveRepoAccessToken(repo, env);
  const number = Number.parseInt(pr, 10);
  const [comments, { reader, signingKey }] = await Promise.all([listComments(repo, number, token, env), openRepository(repo, token, env)]);
  const request = await reader.latestRequest(comments);
  const { title, hashes } = await readTarget(repo, number, request, reader.repositoryNames, token, env);
  if (!hashes.includes(request.hash)) {
    throw new Error(`This request is stale (hash mismatch): record #${number} is not the one that the request describes.`);
  }
  return { token, title, comments, request, reader, signingKey };
}

/** Reads who may sign in a repository and which evidence counts there. */
async function openRepository(repo: string, token: string, env: Env): Promise<{ reader: EvidenceReader; signingKey: SigningKey | null }> {
  const [trust, registry, signingKey] = await Promise.all([
    readTrust(repo, token, env),
    readRepositoryJson<Record<string, SignerProfile>>(repo, "matrices/signer_registry.json", token, env),
    loadSigningKey(env),
  ]);
  const reader = await EvidenceReader.open({
    repository: repo,
    appId: resolveBotAppId(env),
    botLogins: env.QMS_AUTOMATION_BOT_LOGINS || "",
    trust,
    registry,
  });
  const now = Date.now();
  if (reader.keys.isRequiredAt(now) && !(signingKey && reader.keys.isTrustedAt(signingKey.kid, now))) {
    throw new Error("ATTESTATION_SIGNING_KEY of this service is not a current signing key in matrices/signature_trust.json.");
  }
  return { reader, signingKey };
}

/**
 * The title of a record and the hashes that a signature of it may carry, worked
 * out from GitHub's own data. Workflows 2.1, 2.7, and 3.2 define the hashes.
 */
async function readTarget(
  repo: string,
  number: number,
  request: SignatureRequest,
  repositoryNames: string[],
  token: string,
  env: Env
): Promise<{ title: string; hashes: string[] }> {
  if (request.recordType === "pull_request") {
    const pr = await githubGet<{ title?: string; merged?: boolean; merge_commit_sha?: string }>(`/repos/${repo}/pulls/${number}`, token, env);
    const names = pr.merged && pr.merge_commit_sha ? repositoryNames : [];
    return { title: pr.title || "", hashes: await Promise.all(names.map((name) => sha256Hex(`${name}:${pr.merge_commit_sha}`))) };
  }
  if (request.hashScope === "training_issue_content") {
    const issue = await githubGet<{ title?: string; body?: string | null }>(`/repos/${repo}/issues/${number}`, token, env);
    const content = await sha256Hex(issue.body || "");
    return {
      title: issue.title || "",
      hashes: await Promise.all(repositoryNames.map((name) => sha256Hex(`${name}:training_issue:${number}:${content}`))),
    };
  }
  if (request.hashScope === "qms_release_package") {
    const tag = String(request.context.release_tag || "");
    const [release, commit] = await Promise.all([
      githubGet<{ id: number; name?: string; html_url: string; assets: Array<{ name: string; digest?: string }> }>(
        `/repos/${repo}/releases/tags/${encodeURIComponent(tag)}`, token, env
      ),
      githubGet<{ sha: string }>(`/repos/${repo}/commits/${encodeURIComponent(tag)}`, token, env),
    ]);
    const digest = (name: string) => String(release.assets.find((asset) => asset.name === name)?.digest || "").replace(/^sha256:/, "");
    // Compact JSON with sorted keys, as workflow 2.7 hashes it.
    const material = JSON.stringify({
      attestation_scope: "qms_release_package",
      qms_release_manifest_sha256: digest("qms_release_manifest.json"),
      qms_release_snapshot_sha256: digest("qms_release_snapshot.tgz"),
      release_id: release.id,
      release_tag: tag,
      release_url: release.html_url,
      schema_version: 1,
      source_repository: repo,
      source_sha: commit.sha,
    });
    return { title: release.name || tag, hashes: [await sha256Hex(material)] };
  }
  throw new Error(`Cannot check a record with hash scope '${request.hashScope}'.`);
}

async function readTrust(repo: string, token: string, env: Env): Promise<RepositoryTrust> {
  const file = await readRepositoryJson<{ repositories?: Record<string, RepositoryTrust> }>(repo, "matrices/signature_trust.json", token, env);
  return Object.entries(file.repositories || {}).find(([name]) => name.toLowerCase() === repo.toLowerCase())?.[1] || {};
}

/** A JSON file on the default branch. Only a missing file is empty: any other error stops the signature. */
async function readRepositoryJson<T extends object>(repo: string, path: string, token: string, env: Env): Promise<T> {
  let file: { content?: string };
  try {
    file = await githubGet<{ content?: string }>(`/repos/${repo}/contents/${path}`, token, env);
  } catch (error) {
    if (error instanceof GithubError && error.status === 404) return {} as T;
    throw error;
  }
  try {
    return JSON.parse(decodeBase64(file.content || "")) as T;
  } catch {
    throw new Error(`${path} is not valid JSON.`);
  }
}

/** The signer that a security event is about, and the record they were signing. */
interface EventSubject {
  repo: string;
  pr?: string;
  login: string;
  id: number;
}

function subjectOf(session: PersonSession): EventSubject {
  const place = session.type === "pin_session" ? session.ctx : { repo: session.repo };
  return { ...place, login: session.signer_login, id: session.signer_id };
}

/** Logs a security event. It must not get in the signer's way, so a failed post is only logged itself. */
async function reportEvent(
  env: Env,
  { repo, pr, login, id }: EventSubject,
  event: SecurityEvent["event"],
  issuedBy?: string
): Promise<void> {
  const entry = {
    event,
    repository: repo,
    ...(pr && { record_number: Number.parseInt(pr, 10) }),
    user_id: login,
    actor_id: id,
    ...(issuedBy && { issued_by: issuedBy }),
    time: new Date().toISOString(),
    service_version: resolveWorkerVersion(env),
  };
  console.log(JSON.stringify({ type: "security_event", ...entry }));
  if (!EVENT_TEXTS[event]) return;
  try {
    const trust = await readTrust(entry.repository, await resolveRepoAccessToken(entry.repository, env), env);
    if (!trust.security_log) return;
    const issue = parseIssue(trust.security_log);
    await githubPost(`/repos/${issue.repo}/issues/${issue.number}/comments`, await resolveRepoAccessToken(issue.repo, env), { body: formatEvent(entry) }, env);
  } catch (error) {
    console.error(JSON.stringify({ type: "security_log_failed", event, error: String(error) }));
  }
}

async function loadSigningKey(env: Env): Promise<SigningKey | null> {
  const pem = String(env.ATTESTATION_SIGNING_KEY || "").trim();
  return pem ? SigningKey.fromPem(pem) : null;
}

/** Signing in strict mode: with a passkey that was set up with a setup code. */
async function strictSigningPage(env: Env, session: PinSessionState, sessionToken: string, message: PageMessage): Promise<Response> {
  const user = passkeyUser(session);
  const passkeys = requirePasskeyService(env, session);
  const canSign = (await passkeys.count(user)) > 0 && !session.enrolment;
  const page = canSign
    ? setupPages.renderStrictConfirmPage({
        sessionToken,
        options: await passkeys.signingOptions(user, signingStatement(session)),
        facts: signedContentRows(session),
        repo: session.ctx.repo,
        endsSoon: await passkeys.endsSoon(user),
        message,
        workerVersion: resolveWorkerVersion(env),
      })
    : await newPasskeyPage(env, session, sessionToken, message, signedContentRows(session));
  return html(page, message.problem ? 400 : 200);
}

/** Asks for the setup code, and then for the passkey. */
async function newPasskeyPage(env: Env, session: PersonSession, sessionToken: string, message: PageMessage, facts: string[][]): Promise<string> {
  const { repo } = subjectOf(session);
  const { reader } = await openRepository(repo, await resolveRepoAccessToken(repo, env), env);
  return setupPages.renderNewPasskeyPage({
    sessionToken,
    options: session.enrolment
      ? await requirePasskeyService(env, session).enrolmentOptions(passkeyUser(session), session.full_name, sessionToken)
      : null,
    issuers: (reader.strictMode?.setup_code_issuers || []).filter((login) => login.toLowerCase() !== session.signer_login),
    facts,
    message,
    workerVersion: resolveWorkerVersion(env),
  });
}

function setupCodes(env: Env, session: PersonSession): SetupCodes {
  return new SetupCodes(env.PIN_KV, env.PIN_PEPPER, subjectOf(session).repo);
}

async function handleSetupPage(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const repo = await requireStrictRepository(new URL(request.url).searchParams.get("repo") || "", env);
  return html(setupPages.renderSetupStartPage(repo, resolveWorkerVersion(env)), 200, "'self' https:");
}

async function handleSetupStart(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const repo = await requireStrictRepository(String((await request.formData()).get("repo") || ""), env);
  const state: SetupOAuthState = { type: "setup_oauth", repo, exp_state: nowEpoch() + 10 * 60, nonce: randomHex(12) };
  return redirectToGithub(await signToken(state, env.SIGNATURE_STATE_SECRET), env);
}

/** The current name of a repository that has strict mode. It can start later, so that signers can prepare. */
async function requireStrictRepository(name: string, env: Env): Promise<string> {
  if (!/^[\w.-]+\/[\w.-]+$/.test(name.trim())) throw new Error("Unknown route.");
  const repo = await resolveCanonicalRepo(name.trim(), env);
  const { reader } = await openRepository(repo, await resolveRepoAccessToken(repo, env), env);
  if (!reader.strictMode) throw new Error("Strict mode is off for this repository, so signers need no setup code.");
  return repo;
}

async function openSetupSession(state: SetupOAuthState, code: string, env: Env): Promise<Response> {
  const user = await githubGet<GithubUser>("/user", await exchangeGithubCode(code, env), env);
  const subject = { repo: state.repo, login: String(user.login || "").toLowerCase(), id: Number(user.id || 0) };
  const { reader } = await openRepository(state.repo, await resolveRepoAccessToken(state.repo, env), env);
  const { fullName } = await requireRegistered(env, reader, subject, true);
  const session: SetupSessionState = {
    type: "setup_session",
    repo: state.repo,
    full_name: fullName,
    signer_login: subject.login,
    signer_id: subject.id,
    exp_state: nowEpoch() + 10 * 60,
    nonce: randomHex(12),
  };
  return setupPage(env, session, await signToken(session, env.SIGNATURE_STATE_SECRET), {});
}

async function readSetupSession(sessionToken: string, env: Env): Promise<SetupSessionState> {
  const session = (await verifyToken(sessionToken, env.SIGNATURE_STATE_SECRET)) as SetupSessionState;
  if (session.type !== "setup_session") throw new Error("Invalid token: not a setup session.");
  if (session.exp_state < nowEpoch()) throw new Error("Sign session expired. Open the setup page again.");
  return session;
}

async function setupPage(env: Env, session: SetupSessionState, sessionToken: string, message: PageMessage): Promise<Response> {
  const facts = [["Signer", `${session.full_name} (@${session.signer_login})`], ["Repository", session.repo]];
  const hasPasskey = (await requirePasskeyService(env, session).count(passkeyUser(session))) > 0;
  const page = !hasPasskey || session.enrolment
    ? await newPasskeyPage(env, session, sessionToken, message, facts)
    : setupPages.renderSetupPage({
        sessionToken,
        targets: await allowedTargets(env, session),
        login: session.signer_login,
        facts,
        message,
        workerVersion: resolveWorkerVersion(env),
      });
  return html(page, message.problem ? 400 : 200);
}

/** Whom a signer can create a code for: themselves, and everyone if they are an issuer. */
async function allowedTargets(env: Env, session: SetupSessionState): Promise<setupPages.CodeTarget[]> {
  const { reader } = await openRepository(session.repo, await resolveRepoAccessToken(session.repo, env), env);
  await requireRegistered(env, reader, subjectOf(session), true);
  const isIssuer = (reader.strictMode?.setup_code_issuers || []).some((login) => login.toLowerCase() === session.signer_login);
  return reader.signersWithAccount().filter(({ login }) => isIssuer || login === session.signer_login);
}

/** Checks a setup code. The passkey itself is the next step. */
async function handleSetupCode(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const sessionToken = String(form.get("session_token") || "").trim();
  const session = await readPersonSession(sessionToken, env);
  if (!isStrict(session)) throw new Error("Unknown route.");
  const subject = subjectOf(session);
  const attempts = new AttemptLimit(env.PIN_KV, "setup-code", session.signer_id);
  if ((await attempts.left()) === 0) return personPage(env, session, sessionToken, { problem: PAUSED_TEXT });

  const { reader } = await openRepository(subject.repo, await resolveRepoAccessToken(subject.repo, env), env);
  await requireRegistered(env, reader, subject, true);
  const firstCodes = Object.entries(reader.strictMode?.first_setup_codes || {});
  const firstCode = firstCodes.find(([login]) => login.toLowerCase() === session.signer_login)?.[1];
  const enrolment = await setupCodes(env, session).check(subject, String(form.get("setup_code") || ""), firstCode);
  if (!enrolment) {
    const left = await attempts.fail();
    await reportEvent(env, subject, left > 0 ? "setup_code_failed" : "setup_code_paused");
    return personPage(env, session, sessionToken, {
      problem: left > 0 ? "This setup code is wrong, already used, or older than 72 hours." : PAUSED_TEXT,
    });
  }
  await attempts.reset();
  const next = { ...session, enrolment };
  return personPage(env, next, await signToken(next, env.SIGNATURE_STATE_SECRET), { notice: "The code is correct." });
}

/** Shows what the signer is about to confirm with their passkey. */
async function handleSetupOrder(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const sessionToken = String(form.get("session_token") || "").trim();
  const session = await readSetupSession(sessionToken, env);
  const login = String(form.get("target") || "").trim().toLowerCase();
  const target = (await allowedTargets(env, session)).find((entry) => entry.login === login);
  if (!target) return setupPage(env, session, sessionToken, { problem: "Choose who the code is for." });
  const isOwn = target.id === session.signer_id;
  if (!isOwn && form.get("identity_checked") !== "yes") {
    return setupPage(env, session, sessionToken, { problem: "Check who the person is first, then tick the box." });
  }
  const order = { target, is_own: isOwn, remove_passkeys: !isOwn && form.get("remove_passkeys") === "yes" };
  // Its own nonce: each confirmation gives one code.
  const next = { ...session, order, nonce: randomHex(12) };
  const user = passkeyUser(session);
  return html(setupPages.renderOrderPage({
    sessionToken: await signToken(next, env.SIGNATURE_STATE_SECRET),
    options: await requirePasskeyService(env, session).signingOptions(user, orderStatement(next)),
    order,
    workerVersion: resolveWorkerVersion(env),
  }));
}

function orderStatement({ repo, signer_login, signer_id, order, nonce }: SetupSessionState): string {
  return JSON.stringify({ type: "qms-setup-code-statement", version: 1, repository: repo, issued_by: signer_login, issued_by_id: signer_id, ...order, nonce });
}

async function handleSetupIssue(request: Request, env: Env): Promise<Response> {
  assertBaseConfig(env);
  const form = await request.formData();
  const session = await readSetupSession(String(form.get("session_token") || "").trim(), env);
  const { order, ...rest } = session;
  if (!order) throw new Error("Unknown route.");
  // The registry and the list of issuers can have changed since the last step.
  if (!(await allowedTargets(env, session)).some(({ id }) => id === order.target.id)) throw new Error("Unknown route.");
  const passkeys = requirePasskeyService(env, session);
  const restToken = await signToken(rest, env.SIGNATURE_STATE_SECRET);
  const { login, id } = order.target;
  const subject = { repo: session.repo, login, id };
  let code: string;
  try {
    await passkeys.verifySigning(passkeyUser(session), orderStatement(session), String(form.get("credential") || ""));
    code = await setupCodes(env, session).issue(id, { login: session.signer_login, id: session.signer_id }, session.nonce);
  } catch (error) {
    await reportEvent(env, subjectOf(session), "passkey_failed");
    return setupPage(env, rest, restToken, { problem: errorText(error) });
  }
  if (order.remove_passkeys) {
    await passkeys.removeAll({ login, id });
    await reportEvent(env, subject, "passkeys_revoked", session.signer_login);
  }
  await reportEvent(env, subject, "setup_code_issued", session.signer_login);
  return html(setupPages.renderCodePage({
    code,
    order,
    setupUrl: `${stripTrailingSlash(env.PUBLIC_BASE_URL)}/setup?repo=${session.repo}`,
    workerVersion: resolveWorkerVersion(env),
  }));
}

/** The registry entry of a signer. A login can be taken over by someone else, the account ID cannot. */
async function requireRegisteredSigner(
  env: Env,
  record: SigningRecord,
  ctx: SignatureContext,
  login: string,
  id: number
): Promise<{ fullName: string; jobTitle: string }> {
  return requireRegistered(env, record.reader, { ...ctx, login, id }, record.reader.isStrictAt(Date.now()));
}

async function requireRegistered(env: Env, reader: EvidenceReader, subject: EventSubject, strict: boolean): Promise<{ fullName: string; jobTitle: string }> {
  const { login, id } = subject;
  const profile = reader.signerProfile(login);
  const fullName = String(profile?.full_name || "").trim();
  if (!fullName) {
    throw new Error(`Missing full_name for @${login} in matrices/signer_registry.json. Signature cannot proceed.`);
  }
  if (strict && !profile?.github_id) {
    throw new Error(`Missing github_id for @${login} in matrices/signer_registry.json. Strict mode needs it.`);
  }
  if (profile?.github_id && Number(profile.github_id) !== id) {
    await reportEvent(env, subject, "account_mismatch");
    throw new Error(`The GitHub account @${login} does not match the github_id in matrices/signer_registry.json.`);
  }
  return { fullName, jobTitle: String(profile?.job_title || "").trim() };
}

/** The signer's signature if it is on record. Fails when nobody else needs to sign. */
async function findSignature(record: SigningRecord, ctx: SignatureContext, signer: string): Promise<Attestation | null> {
  const signatures = await record.reader.signatures(record.comments, record.request, Number.parseInt(ctx.pr, 10));
  const own = signatures.get(signer.toLowerCase()) || null;
  const required = Math.max(1, Number.parseInt(ctx.required_signatures || "1", 10) || 1);
  const inRole = [...signatures.values()].filter((entry) => entry.signer_role === ctx.role.toLowerCase()).length;
  if (!own && inRole >= required) {
    throw new Error(
      `Signature requirement already satisfied for this record (${inRole}/${required} attestations on file). No additional signatures are needed.`
    );
  }
  // Two ceremonies that end at the same moment can both post. That is harmless:
  // the workflows count one signature per signer and publish once per hash.
  return own;
}

function resolveBotAppId(env: Env): string {
  return String(env.QMS_BOT_APP_ID || "").trim();
}

function resolveBotAppPrivateKey(env: Env): string {
  return String(env.QMS_BOT_APP_PRIVATE_KEY || "").trim();
}

function resolveBotInstallationId(env: Env): string {
  return String(env.QMS_BOT_APP_INSTALLATION_ID || "").trim();
}

async function resolveRepoAccessToken(repo: string, env: Env): Promise<string> {
  const canonicalRepo = await resolveCanonicalRepo(repo, env);
  const appId = resolveBotAppId(env);
  const privateKey = resolveBotAppPrivateKey(env);
  if (!appId || !privateKey) {
    throw new Error("QMS_BOT_APP_ID and QMS_BOT_APP_PRIVATE_KEY must both be configured.");
  }
  return mintGithubInstallationToken(canonicalRepo, appId, privateKey, resolveBotInstallationId(env), env);
}

async function mintGithubInstallationToken(
  repo: string,
  appId: string,
  privateKeyPem: string,
  installationIdHint: string,
  env: Env
): Promise<string> {
  const installationId = installationIdHint || String(await resolveInstallationId(repo, appId, privateKeyPem, env));
  const cacheKey = `${repo}:${installationId}`;
  const cached = githubInstallationTokenCache.get(cacheKey);
  if (cached && cached.expiresAtEpoch > nowEpoch() + 60) {
    return cached.token;
  }

  const appJwt = await createGithubAppJwt(appId, privateKeyPem);
  const payload = await githubPost<{ token?: string; expires_at?: string }>(
    `/app/installations/${installationId}/access_tokens`,
    appJwt,
    {},
    env
  );
  const token = String(payload.token || "").trim();
  if (!token) {
    throw new Error(`GitHub App installation token minting returned no token for installation ${installationId}.`);
  }
  const expiresAtEpoch = Math.floor(Date.parse(String(payload.expires_at || "")) / 1000) || (nowEpoch() + 50 * 60);
  githubInstallationTokenCache.set(cacheKey, { token, expiresAtEpoch });
  return token;
}

async function resolveInstallationId(repo: string, appId: string, privateKeyPem: string, env: Env): Promise<number> {
  const appJwt = await createGithubAppJwt(appId, privateKeyPem);
  const installation = await githubGet<{ id?: number }>(
    `/repos/${repo}/installation`,
    appJwt,
    env
  );
  const installationId = Number(installation.id || 0);
  if (!Number.isInteger(installationId) || installationId < 1) {
    throw new Error(`Unable to resolve GitHub App installation for ${repo}.`);
  }
  return installationId;
}

async function resolveCanonicalRepo(repo: string, env: Env): Promise<string> {
  const normalizedRepo = repo.trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalizedRepo)) {
    throw new Error("Invalid repository.");
  }

  const repoAliases = resolveRepoAliases(env);
  const aliasTarget = repoAliases.get(normalizedRepo.toLowerCase()) || normalizedRepo;

  const cached = githubCanonicalRepoCache.get(normalizedRepo.toLowerCase());
  if (cached) {
    return cached;
  }
  const aliasedCached = githubCanonicalRepoCache.get(aliasTarget.toLowerCase());
  if (aliasedCached) {
    githubCanonicalRepoCache.set(normalizedRepo.toLowerCase(), aliasedCached);
    return aliasedCached;
  }

  const appId = resolveBotAppId(env);
  const privateKey = resolveBotAppPrivateKey(env);
  if (!appId || !privateKey) {
    githubCanonicalRepoCache.set(normalizedRepo.toLowerCase(), aliasTarget);
    githubCanonicalRepoCache.set(aliasTarget.toLowerCase(), aliasTarget);
    return aliasTarget;
  }

  try {
    const appJwt = await createGithubAppJwt(appId, privateKey);
    const repoInfo = await githubGet<{ full_name?: string }>(`/repos/${aliasTarget}`, appJwt, env);
    const canonical = String(repoInfo.full_name || "").trim();
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(canonical)) {
      githubCanonicalRepoCache.set(normalizedRepo.toLowerCase(), canonical);
      githubCanonicalRepoCache.set(aliasTarget.toLowerCase(), canonical);
      githubCanonicalRepoCache.set(canonical.toLowerCase(), canonical);
      return canonical;
    }
  } catch {
    // Fall back to the explicit alias target or provided locator if metadata lookup is unavailable.
  }

  githubCanonicalRepoCache.set(normalizedRepo.toLowerCase(), aliasTarget);
  githubCanonicalRepoCache.set(aliasTarget.toLowerCase(), aliasTarget);
  return aliasTarget;
}

function resolveRepoAliases(env: Env): Map<string, string> {
  const aliases = new Map<string, string>();
  for (const [source, target] of Object.entries(DEFAULT_REPO_ALIASES)) {
    aliases.set(source.toLowerCase(), target);
  }

  const raw = String(env.REPO_ALIASES_JSON || "").trim();
  if (!raw) {
    return aliases;
  }

  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return aliases;
    }
    for (const [source, target] of Object.entries(parsed)) {
      const normalizedSource = String(source || "").trim();
      const normalizedTarget = String(target || "").trim();
      if (
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalizedSource) &&
        /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(normalizedTarget)
      ) {
        aliases.set(normalizedSource.toLowerCase(), normalizedTarget);
      }
    }
  } catch {
    // Ignore malformed alias configuration and keep built-in compatibility aliases.
  }

  return aliases;
}

async function createGithubAppJwt(appId: string, privateKeyPem: string): Promise<string> {
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const payload = base64UrlEncode(
    new TextEncoder().encode(
      JSON.stringify({
        iat: nowEpoch() - 60,
        exp: nowEpoch() + 9 * 60,
        iss: appId,
      })
    )
  );
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "pkcs8",
    pemToPkcs8Buffer(privateKeyPem),
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    toArrayBuffer(new TextEncoder().encode(signingInput))
  );
  return `${signingInput}.${base64UrlEncode(new Uint8Array(signature))}`;
}

async function getPinStatus(env: Env, githubUserId: number, githubLogin: string): Promise<PinStatus> {
  if (!Number.isFinite(githubUserId) || githubUserId < 1) {
    throw new Error("Unable to resolve GitHub user ID for PIN lookup.");
  }
  const raw = await env.PIN_KV.get(pinKvKey(githubUserId));
  if (!raw) {
    return {
      active: false,
      expiringSoon: false,
      expiresAtEpoch: null,
      createdAtEpoch: null,
      record: null,
      missingOrExpired: true,
    };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(raw);
  } catch {
    await env.PIN_KV.delete(pinKvKey(githubUserId));
    return {
      active: false,
      expiringSoon: false,
      expiresAtEpoch: null,
      createdAtEpoch: null,
      record: null,
      missingOrExpired: true,
    };
  }

  const now = nowEpoch();
  if (
    parsed.version !== "2" ||
    parsed.pin_kdf !== "PBKDF2-SHA256" ||
    !Number.isInteger(parsed.pin_iterations) ||
    parsed.pin_iterations < 100000 ||
    !/^[a-f0-9]{32,128}$/i.test(String(parsed.pin_salt_hex || "")) ||
    String(parsed.pin_salt_hex || "").length % 2 !== 0 ||
    !/^[a-f0-9]{64}$/i.test(String(parsed.pin_hash_hex || "")) ||
    !Number.isFinite(parsed.created_at_epoch) ||
    !Number.isFinite(parsed.expires_at_epoch) ||
    Number(parsed.github_user_id) !== githubUserId ||
    String(parsed.github_login || "").toLowerCase() !== String(githubLogin || "").toLowerCase() ||
    parsed.expires_at_epoch <= now
  ) {
    await env.PIN_KV.delete(pinKvKey(githubUserId));
    return {
      active: false,
      expiringSoon: false,
      expiresAtEpoch: null,
      createdAtEpoch: null,
      record: null,
      missingOrExpired: true,
    };
  }

  const record: PinRecord = {
    version: "2",
    github_user_id: Number(parsed.github_user_id),
    github_login: String(parsed.github_login || ""),
    pin_kdf: "PBKDF2-SHA256",
    pin_iterations: Number(parsed.pin_iterations),
    pin_salt_hex: String(parsed.pin_salt_hex || "").toLowerCase(),
    pin_hash_hex: String(parsed.pin_hash_hex || "").toLowerCase(),
    created_at_epoch: Number(parsed.created_at_epoch),
    expires_at_epoch: Number(parsed.expires_at_epoch),
  };

  const secondsToExpiry = parsed.expires_at_epoch - now;
  return {
    active: true,
    expiringSoon: secondsToExpiry < PIN_WARNING_SECONDS,
    expiresAtEpoch: parsed.expires_at_epoch,
    createdAtEpoch: parsed.created_at_epoch,
    record,
    missingOrExpired: false,
  };
}

async function writePinRecord(env: Env, githubUserId: number, githubLogin: string, pin: string): Promise<number> {
  if (!/^\d{6}$/.test(pin)) {
    throw new Error("PIN must be exactly 6 digits.");
  }
  const createdAt = nowEpoch();
  const saltHex = randomHex(PIN_SALT_BYTES);
  const payload: PinRecord = {
    version: "2",
    github_user_id: githubUserId,
    github_login: githubLogin,
    pin_kdf: "PBKDF2-SHA256",
    pin_iterations: PIN_KDF_ITERATIONS,
    pin_salt_hex: saltHex,
    pin_hash_hex: await pbkdf2Sha256Hex(pinMaterial(pin, env.PIN_PEPPER), saltHex, PIN_KDF_ITERATIONS),
    created_at_epoch: createdAt,
    expires_at_epoch: createdAt + PIN_TTL_SECONDS,
  };
  await env.PIN_KV.put(pinKvKey(githubUserId), JSON.stringify(payload), {
    expirationTtl: PIN_TTL_SECONDS,
  });
  return createdAt;
}

function pinMaterial(pin: string, pepper: string): string {
  const p = String(pepper || "").trim();
  return p ? `${pin}:${p}` : pin;
}

async function pbkdf2Sha256Hex(value: string, saltHex: string, iterations: number): Promise<string> {
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(value),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: "PBKDF2",
      hash: "SHA-256",
      salt: toArrayBuffer(hexToBytes(saltHex)),
      iterations,
    },
    keyMaterial,
    256
  );
  return bytesToHex(new Uint8Array(bits));
}

function pinKvKey(githubUserId: number): string {
  return `pin:v1:gh:${githubUserId}`;
}

class GithubError extends Error {
  readonly status: number;
  constructor(method: string, path: string, status: number, text: string) {
    super(`GitHub API ${method} ${path} failed (${status}): ${text}`);
    this.status = status;
  }
}

async function githubGet<T>(path: string, token: string, env: Env): Promise<T> {
  const res = await fetch(`${githubApiBase(env)}${path}`, {
    method: "GET",
    headers: githubHeaders(token),
  });
  if (!res.ok) {
    throw new GithubError("GET", path, res.status, await res.text());
  }
  return (await res.json()) as T;
}

async function listComments(repo: string, issueNumber: number, token: string, env: Env): Promise<IssueComment[]> {
  const comments: IssueComment[] = [];
  for (let page = 1; ; page += 1) {
    const batch = await githubGet<IssueComment[]>(
      `/repos/${repo}/issues/${issueNumber}/comments?per_page=100&page=${page}`,
      token,
      env
    );
    comments.push(...batch);
    if (batch.length < 100) return comments;
  }
}

async function githubPost<T>(path: string, token: string, payload: unknown, env: Env): Promise<T> {
  const res = await fetch(`${githubApiBase(env)}${path}`, {
    method: "POST",
    headers: {
      ...githubHeaders(token),
      "content-type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new GithubError("POST", path, res.status, await res.text());
  }
  return (await res.json()) as T;
}

function githubHeaders(token: string): Record<string, string> {
  return {
    authorization: `Bearer ${token}`,
    accept: "application/vnd.github+json",
    "user-agent": "dearauditor-qms-baseline-signature-service",
    "x-github-api-version": "2022-11-28",
  };
}

function githubApiBase(env: Env): string {
  return stripTrailingSlash(env.GITHUB_API_BASE_URL || "https://api.github.com");
}

async function hmacHexAsync(data: string, secret: string): Promise<string> {
  const keyData = new TextEncoder().encode(secret);
  const dataBytes = new TextEncoder().encode(data);
  const key = await crypto.subtle.importKey("raw", keyData, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, dataBytes);
  return bytesToHex(new Uint8Array(sig));
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i += 1) {
    out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return out === 0;
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  if (hex.length % 2 !== 0) throw new Error("Invalid hex length.");
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    out[i / 2] = Number.parseInt(hex.slice(i, i + 2), 16);
  }
  return out;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4 || 4)) % 4);
  return base64ToBytes(padded);
}

function decodeBase64(value: string): string {
  return new TextDecoder().decode(decodeBase64Loose(value, "base64 content"));
}

function pemToPkcs8Buffer(pem: string): ArrayBuffer {
  let normalized = String(pem || "").trim();
  if (
    (normalized.startsWith('"') && normalized.endsWith('"')) ||
    (normalized.startsWith("'") && normalized.endsWith("'"))
  ) {
    normalized = normalized.slice(1, -1).trim();
  }
  normalized = normalized.replace(/\\r\\n/g, "\n").replace(/\\n/g, "\n").replace(/\\r/g, "\r");
  normalized = normalized.replace(/^QMS_BOT_APP_PRIVATE_KEY\s*=\s*/i, "").trim();

  if (!normalized) {
    throw new Error("GitHub App private key is empty or invalid.");
  }

  if (normalized.includes("-----BEGIN")) {
    return pemOrDerTextToPkcs8Buffer(normalized);
  }

  const decoded = decodeBase64Loose(normalized, "GitHub App private key");
  const decodedText = tryDecodeUtf8(decoded).trim();
  if (decodedText.includes("-----BEGIN")) {
    return pemOrDerTextToPkcs8Buffer(decodedText);
  }

  return classifyDerPrivateKey(decoded, "GitHub App private key");
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function pemOrDerTextToPkcs8Buffer(text: string): ArrayBuffer {
  const isPkcs1RsaPem = text.includes("-----BEGIN RSA PRIVATE KEY-----");
  const base64 = text
    .replace(/-----BEGIN RSA PRIVATE KEY-----/g, "")
    .replace(/-----END RSA PRIVATE KEY-----/g, "")
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  if (!base64) {
    throw new Error("GitHub App private key is empty or invalid.");
  }
  const der = decodeBase64Loose(base64, "GitHub App private key PEM body");
  return isPkcs1RsaPem ? wrapPkcs1RsaPrivateKeyAsPkcs8(der) : classifyDerPrivateKey(der, "GitHub App private key");
}

function classifyDerPrivateKey(der: Uint8Array, label: string): ArrayBuffer {
  const derKind = detectPrivateKeyDerKind(der);
  if (derKind === "pkcs1") {
    return wrapPkcs1RsaPrivateKeyAsPkcs8(der);
  }
  if (derKind === "pkcs8") {
    return toArrayBuffer(der);
  }
  throw new Error(`${label} is not a supported PKCS#1 or PKCS#8 private key format.`);
}

function detectPrivateKeyDerKind(der: Uint8Array): "pkcs1" | "pkcs8" | "unknown" {
  let offset = 0;
  if (der[offset++] !== 0x30) {
    return "unknown";
  }
  offset = skipDerLength(der, offset);
  if (offset < 0 || der[offset++] !== 0x02) {
    return "unknown";
  }
  offset = skipDerLength(der, offset);
  if (offset < 0) {
    return "unknown";
  }
  if (offset >= der.length) {
    return "unknown";
  }
  if (der[offset] === 0x30) {
    return "pkcs8";
  }
  if (der[offset] === 0x02) {
    return "pkcs1";
  }
  return "unknown";
}

function skipDerLength(der: Uint8Array, offset: number): number {
  if (offset >= der.length) return -1;
  const first = der[offset++];
  if ((first & 0x80) === 0) {
    return offset + first;
  }
  const count = first & 0x7f;
  if (count < 1 || count > 4 || offset + count > der.length) {
    return -1;
  }
  let length = 0;
  for (let i = 0; i < count; i += 1) {
    length = (length << 8) | der[offset + i];
  }
  return offset + count + length;
}

function decodeBase64Loose(value: string, label: string): Uint8Array {
  const normalized = String(value || "").replace(/\s+/g, "");
  try {
    return base64ToBytes(normalized);
  } catch {
    throw new Error(`${label} is not valid base64 data.`);
  }
}

function tryDecodeUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder().decode(bytes);
  } catch {
    return "";
  }
}

function wrapPkcs1RsaPrivateKeyAsPkcs8(pkcs1Der: Uint8Array): ArrayBuffer {
  const version = new Uint8Array([0x02, 0x01, 0x00]);
  const rsaAlgorithmIdentifier = new Uint8Array([
    0x30, 0x0d,
    0x06, 0x09,
    0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01,
    0x05, 0x00,
  ]);
  const privateKeyOctetString = derEncode(0x04, pkcs1Der);
  return toArrayBuffer(derEncode(0x30, concatBytes(version, rsaAlgorithmIdentifier, privateKeyOctetString)));
}

function derEncode(tag: number, value: Uint8Array): Uint8Array {
  return concatBytes(new Uint8Array([tag]), derEncodeLength(value.length), value);
}

function derEncodeLength(length: number): Uint8Array {
  if (length < 0x80) {
    return new Uint8Array([length]);
  }
  const bytes: number[] = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return new Uint8Array([0x80 | bytes.length, ...bytes]);
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const totalLength = parts.reduce((sum, part) => sum + part.length, 0);
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const part of parts) {
    result.set(part, offset);
    offset += part.length;
  }
  return result;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function nowEpoch(): number {
  return Math.floor(Date.now() / 1000);
}

function randomHex(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return bytesToHex(arr);
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/g, "");
}

function wantsJsonResponse(request: Request, form: FormData): boolean {
  return String(form.get("response_format") || "").trim().toLowerCase() === "json" || wantsJson(request);
}

function wantsJson(request: Request): boolean {
  const accept = String(request.headers.get("accept") || "").toLowerCase();
  return accept.includes("application/json");
}

function resolveWorkerVersion(env: Env): string {
  const raw = String(env.WORKER_VERSION || "").trim();
  return raw || "dev-unversioned";
}

function parseRequestLocatorFromParams(params: URLSearchParams): { repo: string; pr: string; signer: string; role: string } {
  return {
    repo: String(params.get("repo") || "").trim(),
    pr: String(params.get("pr") || "").trim(),
    signer: String(params.get("signer") || "").trim().toLowerCase(),
    role: String(params.get("role") || "").trim(),
  };
}

function requestLocatorFromFormData(form: FormData): { repo: string; pr: string; signer: string; role: string } {
  return {
    repo: String(form.get("repo") || "").trim(),
    pr: String(form.get("pr") || "").trim(),
    signer: String(form.get("signer") || "").trim().toLowerCase(),
    role: String(form.get("role") || "").trim(),
  };
}

function hasLegacySignedContextParams(params: URLSearchParams): boolean {
  const required = ["repo", "pr", "hash", "meaning", "role", "signer", "exp", "sig"];
  return required.every((key) => String(params.get(key) || "").trim() !== "");
}

function hasRequestLocatorParams(params: URLSearchParams): boolean {
  const required = ["repo", "pr", "signer"];
  return required.every((key) => String(params.get(key) || "").trim() !== "");
}

function hasLegacySignedContextFormData(form: FormData): boolean {
  const required = ["repo", "pr", "hash", "meaning", "role", "signer", "exp", "sig"];
  return required.every((key) => String(form.get(key) || "").trim() !== "");
}

/** `formAction` is wider only on the page whose form leads to the GitHub login, and from there to a company login. */
function html(content: string, status = 200, formAction = "'self'"): Response {
  const headers = { ...HTML_HEADERS, "content-security-policy": `${CONTENT_SECURITY_POLICY}; form-action ${formAction}` };
  return new Response(content, { status, headers });
}

function json(content: unknown, status = 200): Response {
  return new Response(JSON.stringify(content), { status, headers: JSON_HEADERS });
}

function renderErrorResponse(error: unknown, workerVersion: string): Response {
  const presentation = classifyError(error);
  try {
    return html(renderErrorPage(presentation, workerVersion), presentation.status);
  } catch {
    const summary = `${presentation.title}\n\n${presentation.summary}`;
    return new Response(summary, {
      status: presentation.status,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
}

function classifyError(error: unknown): ErrorPresentation {
  const details = String(error instanceof Error ? error.message : error || "Unexpected worker error.").trim();
  const normalized = details.toLowerCase();
  const defaultNextSteps = [
    "Return to the GitHub pull request or issue comment and open the latest signature link.",
    "If the problem keeps happening, contact the QMS administrator and include the technical details below.",
  ];

  if (normalized === "unknown route.") {
    return {
      status: 404,
      title: "Page not found",
      summary: "This address is not a valid QMS signature route.",
      nextSteps: [
        "Open the signature ceremony link directly from the GitHub request comment.",
        "If you typed the URL manually, discard it and use the latest link from GitHub.",
      ],
      technicalDetails: details,
    };
  }

  if (
    normalized.includes("signing link expired") ||
    normalized.includes("legacy signing link expired") ||
    normalized.includes("sign session expired") ||
    normalized.includes("pin session expired") ||
    normalized.includes("invalid signature token") ||
    normalized.includes("invalid signed link payload") ||
    normalized.includes("invalid token")
  ) {
    return {
      status: 400,
      title: "This signing session is no longer valid",
      summary: "The link or in-progress signing session has expired or is no longer accepted.",
      nextSteps: defaultNextSteps,
      technicalDetails: details,
    };
  }

  if (normalized.includes("strict mode is off")) {
    return {
      status: 404,
      title: "No setup needed",
      summary: "This repository does not use strict mode, so there are no setup codes. You set up your PIN or passkey when you sign.",
      nextSteps: ["Open your signature link in the GitHub request comment."],
      technicalDetails: details,
    };
  }

  if (normalized.includes("edited after it was posted")) {
    return {
      status: 409,
      title: "This signature request was changed",
      summary: "Someone edited the request comment after it was posted, so it cannot be signed. A new request is needed.",
      nextSteps: [
        "Ask the QMS administrator to post a new request: run workflow 2.1 for a pull request or 2.7 for a release, or edit and save a training issue.",
        "Then open the signature link in the new comment.",
      ],
      technicalDetails: details,
    };
  }

  if (normalized.includes("stale (hash mismatch)") || normalized.includes("latest request comment")) {
    return {
      status: 409,
      title: "This signature request is out of date",
      summary: "The request changed after this signing flow started, so the worker refused to continue with stale context.",
      nextSteps: [
        "Open the latest signature link from the GitHub request comment.",
        "If the request was just updated, refresh GitHub and retry from the newest comment state.",
      ],
      technicalDetails: details,
    };
  }

  if (
    normalized.includes("you are signed in as") ||
    normalized.includes("does not match the github_id") ||
    normalized.includes("is not eligible for this request") ||
    normalized.includes("is not assigned a signature slot") ||
    normalized.includes("does not match the current request slot") ||
    normalized.includes("role '") ||
    normalized.includes("unable to resolve signer role")
  ) {
    return {
      status: 403,
      title: "You are not authorized for this signature request",
      summary: "The current GitHub account or signer assignment does not match the request that is being signed.",
      nextSteps: [
        "Confirm you are signed into the correct GitHub account for this request.",
        "Open your own signer link from the GitHub request comment instead of reusing someone else's link.",
      ],
      technicalDetails: details,
    };
  }

  if (
    normalized.includes("missing required configuration") ||
    normalized.includes("missing required repository access configuration") ||
    normalized.includes("missing required kv binding") ||
    normalized.includes("attestation_signing_key") ||
    normalized.includes("missing github_id") ||
    normalized.includes("signature_trust.json")
  ) {
    return {
      status: 500,
      title: "Signature service is not configured correctly",
      summary: "The signing worker is missing required configuration and cannot complete the ceremony right now.",
      nextSteps: [
        "Contact the QMS administrator to repair the signature worker configuration.",
        "Retry after the worker configuration has been updated.",
      ],
      technicalDetails: details,
    };
  }

  if (
    normalized.includes("github api get") ||
    normalized.includes("github api post") ||
    normalized.includes("github oauth exchange failed") ||
    normalized.includes("gitHub app".toLowerCase())
  ) {
    return {
      status: 502,
      title: "The signature service could not complete a GitHub check",
      summary: "The worker could not finish a required GitHub API or OAuth step.",
      nextSteps: [
        "Wait a moment and retry from the latest GitHub signature link.",
        "If the problem persists, contact the QMS administrator and include the technical details below.",
      ],
      technicalDetails: details,
    };
  }

  return {
    status: 500,
    title: "Unable to complete the signature request",
    summary: "The worker hit an unexpected condition before it could finish the signing ceremony.",
    nextSteps: defaultNextSteps,
    technicalDetails: details,
  };
}

function renderLandingPage(baseUrl: string, workerVersion: string): string {
  const title = "DearAuditor Open QMS Baseline Signature";
  const safeBaseUrl = stripTrailingSlash(baseUrl);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root {
      --bg: #f3f6f8;
      --card: #ffffff;
      --ink: #13263a;
      --muted: #536273;
      --line: #d7e0e7;
      --accent: #143246;
      --accent-soft: #edf3f6;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: radial-gradient(circle at top, #ffffff 0%, #f3f6f8 58%, #e8eef2 100%);
      color: var(--ink);
      font: 16px/1.45 "Segoe UI", "Avenir Next", "Helvetica Neue", sans-serif;
      padding: 24px;
    }
    .card {
      width: min(720px, 100%);
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 18px;
      box-shadow: 0 18px 44px rgba(14, 34, 54, 0.08);
      padding: 28px 28px 24px;
      text-align: center;
    }
    .mark {
      width: 128px;
      height: 128px;
      margin: 0 auto 18px;
      display: block;
    }
    h1 {
      margin: 0;
      font-size: 32px;
      line-height: 1.1;
      letter-spacing: -0.03em;
    }
    p {
      margin: 14px auto 0;
      max-width: 540px;
      color: var(--muted);
      font-size: 18px;
    }
    .links {
      margin-top: 22px;
      display: flex;
      flex-wrap: wrap;
      gap: 12px;
      justify-content: center;
    }
    .link {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: 180px;
      padding: 12px 16px;
      border-radius: 999px;
      border: 1px solid var(--line);
      text-decoration: none;
      color: var(--accent);
      background: var(--accent-soft);
      font-weight: 700;
    }
    .meta {
      margin-top: 18px;
      color: var(--muted);
      font-size: 13px;
    }
    .version {
      margin-top: 8px;
      color: var(--muted);
      font-size: 13px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
  </style>
</head>
<body>
  <main class="card">
    ${renderSignatureBadgeSvg()}
    <h1>DearAuditor Open QMS Baseline Signature</h1>
    <p>Signature service for DearAuditor Open QMS Baseline, a GitHub-based QMS aligned with ISO 13485, ISO 14971, IEC 62304, and IEC 62366-1.</p>
    <div class="links">
      <a class="link" href="${escapeHtml(PROJECT_REPO_URL)}" target="_blank" rel="noreferrer">Open Baseline Repository</a>
    </div>
    <div class="meta">Service URL: ${escapeHtml(safeBaseUrl)}</div>
    <div class="version">Worker version: ${escapeHtml(workerVersion)}</div>
  </main>
</body>
</html>`;
}

function renderSignatureBadgeSvg(): string {
  return `<svg class="mark" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="QMS SIGN by DearAuditor logo">
  <defs>
    <linearGradient id="badgeBg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0d2432"/>
      <stop offset="55%" stop-color="#15384b"/>
      <stop offset="100%" stop-color="#0a1822"/>
    </linearGradient>
    <linearGradient id="badgeAccent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#f2c86a"/>
      <stop offset="100%" stop-color="#86d5de"/>
    </linearGradient>
  </defs>
  <rect width="512" height="512" rx="256" fill="url(#badgeBg)"/>
  <circle cx="256" cy="256" r="226" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="14"/>
  <circle cx="256" cy="256" r="186" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="8"/>
  <path d="M122 152h268" fill="none" stroke="url(#badgeAccent)" stroke-width="18" stroke-linecap="round"/>
  <rect x="150" y="174" width="212" height="122" rx="34" fill="#f6efe2"/>
  <path d="M188 206h136" fill="none" stroke="#d9d1c3" stroke-width="10" stroke-linecap="round" opacity=".7"/>
  <circle cx="186" cy="238" r="10" fill="#203040"/>
  <circle cx="214" cy="238" r="10" fill="#203040"/>
  <circle cx="242" cy="238" r="10" fill="#203040"/>
  <circle cx="270" cy="238" r="10" fill="#203040"/>
  <circle cx="298" cy="238" r="10" fill="#203040"/>
  <circle cx="326" cy="238" r="10" fill="#86d5de"/>
  <path d="M198 268h116" fill="none" stroke="#f2c86a" stroke-width="14" stroke-linecap="round"/>
  <g fill="#f6fbff" font-family="'Avenir Next', 'Segoe UI', sans-serif" text-anchor="middle">
    <text x="256" y="368" font-size="44" font-weight="800" letter-spacing="6">QMS SIGN</text>
    <text x="256" y="412" font-size="24" font-weight="700" letter-spacing="2.5" opacity=".82">by DearAuditor</text>
  </g>
</svg>`;
}

function renderSignPage(
  ctx: SignatureContext,
  title: string,
  provider: string,
  baseUrl: string,
  workerVersion: string
): string {
  const providerLabel = provider === "github" ? "GitHub" : provider;
  const formAction = `${stripTrailingSlash(baseUrl)}/auth/start`;
  const requestUrl = `https://github.com/${ctx.repo}/issues/${ctx.pr}`;
  const recordTypeLabel = ctx.record_type === "issue" ? "Issue" : "Pull Request";
  const hashScopeLabel = ctx.hash_scope ? ctx.hash_scope.replace(/_/g, " ") : "signature scope";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>DearAuditor Open QMS Baseline Sign</title>
  <style>
    :root {
      --bg: #f6f8fb;
      --card: #ffffff;
      --ink: #13203a;
      --muted: #4b5a7a;
      --line: #d5dced;
      --action: #0f3d7a;
      --action-ink: #ffffff;
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: linear-gradient(145deg,#f2f6ff,#f8fafc 50%,#eef3ff); color: var(--ink); font: 16px/1.45 "Segoe UI", "Avenir Next", "Helvetica Neue", sans-serif; }
    .wrap { max-width: 880px; margin: 28px auto; padding: 0 18px; }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 14px 40px rgba(17,39,84,.08); overflow: hidden; }
    .head { background: #12213d; color: #f7faff; padding: 18px 20px; }
    .head h1 { margin: 0 0 4px; font-size: 25px; font-weight: 700; }
    .head p { margin: 0; color: #dce7ff; }
    .section { padding: 18px 20px; border-top: 1px solid var(--line); }
    .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    .k { font-size: 12px; text-transform: uppercase; color: var(--muted); letter-spacing: .04em; }
    .v { overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: #f4f7fe; border: 1px solid var(--line); border-radius: 8px; padding: 8px 10px; }
    label { display: block; font-weight: 650; margin-bottom: 8px; }
    input[type="text"] { box-sizing: border-box; width: 100%; padding: 12px; border: 1px solid #b8c6e2; border-radius: 10px; font-size: 16px; }
    .hint { margin-top: 6px; color: var(--muted); font-size: 13px; }
    .btn { margin-top: 14px; border: none; border-radius: 10px; padding: 12px 16px; font-size: 15px; font-weight: 650; background: var(--action); color: var(--action-ink); cursor: pointer; }
    .btn:hover { filter: brightness(1.08); }
    .btn[disabled] { opacity: .68; cursor: not-allowed; filter: none; }
    .foot { font-size: 12px; color: var(--muted); }
    .version { margin-top: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    a { color: #1b4ea4; }
    @media (max-width: 720px) { .grid { grid-template-columns: 1fr; } }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head">
        <h1>QMS Signature Ceremony</h1>
        <p>Check the record, log in with ${escapeHtml(providerLabel)}, then confirm.</p>
      </div>
      <div class="section">
        <div class="grid">
          <div style="grid-column:1/-1;"><div class="k">Title</div><div class="v">${escapeHtml(title)}</div></div>
          <div><div class="k">Repository</div><div class="v">${escapeHtml(ctx.repo)}</div></div>
          <div><div class="k">${escapeHtml(recordTypeLabel)} Number</div><div class="v">${escapeHtml(ctx.pr)}</div></div>
          <div><div class="k">Target Hash (${escapeHtml(hashScopeLabel)})</div><div class="v">${escapeHtml(ctx.hash)}</div></div>
          <div><div class="k">Meaning of Signature</div><div class="v">${escapeHtml(ctx.meaning)}</div></div>
          <div><div class="k">Signer Role</div><div class="v">${escapeHtml(ctx.role)}</div></div>
          <div><div class="k">Designated Signer</div><div class="v">@${escapeHtml(ctx.signer)}</div></div>
        </div>
      </div>
      <div class="section">
        <form action="${escapeHtml(formAction)}" method="post" data-submit-guard="1">
          <input type="hidden" name="provider" value="${escapeHtml(provider)}" />
          <input type="hidden" name="repo" value="${escapeHtml(ctx.repo)}" />
          <input type="hidden" name="pr" value="${escapeHtml(ctx.pr)}" />
          <input type="hidden" name="signer" value="${escapeHtml(ctx.signer)}" />
          <button class="btn" type="submit" data-processing-text="Opening GitHub...">Continue with ${escapeHtml(providerLabel)}</button>
        </form>
      </div>
      <div class="section foot">
        Record: <a href="${escapeHtml(requestUrl)}" target="_blank" rel="noreferrer">${escapeHtml(requestUrl)}</a>
        <div class="version">Worker version: ${escapeHtml(workerVersion)}</div>
      </div>
    </div>
  </div>
  <script src="/assets/page.js" defer></script>
</body>
</html>`;
}

function renderPinSetupPage(
  session: PinSessionState,
  sessionToken: string,
  workerVersion: string,
  passkeyPanel: string,
  message: string
): string {
  const formAction = `/pin/complete`;
  const recordUrl = `https://github.com/${session.ctx.repo}/issues/${session.ctx.pr}`;
  const recordTypeLabel = session.ctx.record_type === "issue" ? "Issue" : "Pull Request";
  const pinExplanation = `<p class="explain">${escapeHtml(PIN_EXPLANATION_TEXT)}</p>`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${passkeyPanel ? "Set Up Signing" : "Set QMS Signature PIN"}</title>
  <style>
    body { margin: 0; font: 16px/1.45 "Segoe UI", "Avenir Next", sans-serif; background: #f4f8ff; color: #15223a; }
    .wrap { max-width: 760px; margin: 34px auto; padding: 0 16px; }
    .card { background: #fff; border: 1px solid #d6deef; border-radius: 14px; box-shadow: 0 12px 32px rgba(19,36,78,.09); }
    .head { padding: 16px 20px; background: #123260; color: #fff; border-radius: 14px 14px 0 0; }
    .body { padding: 16px 20px; }
    .explain { background: #eef5ff; border: 1px solid #c9daf8; border-radius: 10px; padding: 12px; color: #21375f; }
    .k { color: #4d5f84; font-size: 13px; margin-top: 8px; }
    .v { overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: #f2f6ff; border: 1px solid #d6deef; border-radius: 8px; padding: 8px; }
    label { display: block; margin-top: 12px; font-weight: 600; }
    input[type="password"] { box-sizing: border-box; width: 100%; margin-top: 6px; padding: 12px; border: 1px solid #b8c6e2; border-radius: 10px; font-size: 16px; letter-spacing: .2em; }
    .hint { color: #5d6f92; font-size: 13px; margin-top: 6px; }
    .btn { margin-top: 14px; border: none; border-radius: 10px; padding: 12px 16px; font-size: 15px; font-weight: 650; background: #0f3d7a; color: #fff; cursor: pointer; }
    .btn[disabled] { opacity: .68; cursor: not-allowed; }
    .version { margin-top: 14px; color: #5d6f92; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    a { color: #1b4ea4; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head"><h2>${passkeyPanel ? "Choose How You Sign" : "Set Your QMS Signature PIN"}</h2></div>
      <div class="body">
        ${message}
        ${passkeyPanel ? "" : pinExplanation}
        ${renderSignedContent(session)}

        ${passkeyPanel && `${passkeyPanel}<h3 style="margin:22px 0 0;">Or set a PIN</h3>${pinExplanation}`}
        <form action="${escapeHtml(formAction)}" method="post" data-submit-guard="1">
          <input type="hidden" name="session_token" value="${escapeHtml(sessionToken)}" />
          <input type="hidden" name="mode" value="setup" />
          <label for="pin">New 6-digit PIN</label>
          <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required />
          <label for="pin_confirm">Confirm PIN</label>
          <input id="pin_confirm" name="pin_confirm" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required />
          <div class="hint">PIN is salted + PBKDF2-hashed and stored for 60 days. It expires automatically and must be renewed.</div>
          <button class="btn" type="submit" data-processing-text="Submitting...">Set PIN and Sign</button>
        </form>

        <p><a href="${escapeHtml(recordUrl)}" target="_blank" rel="noreferrer">Open ${escapeHtml(recordTypeLabel)}</a></p>
        <div class="version">Worker version: ${escapeHtml(workerVersion)}</div>
      </div>
    </div>
  </div>
  <script src="/assets/page.js" defer></script>
</body>
</html>`;
}

/** What the signature covers. Shown wherever the signer can confirm. */
function renderSignedContent(session: PinSessionState): string {
  return renderFacts(signedContentRows(session));
}

function signedContentRows({ ctx, record_title, full_name, signer_login }: PinSessionState): string[][] {
  const type = ctx.record_type === "issue" ? "Issue" : "Pull Request";
  return [
    ["You are signing", record_title],
    [`Repository / ${type}`, `${ctx.repo} #${ctx.pr}`],
    ["Signer", `${full_name} (@${signer_login})`],
    ["Role / Meaning", `${ctx.role} / ${ctx.meaning}`],
    ["Record hash", ctx.hash],
  ];
}

/** Adds this device, and removes the signer's passkeys if there are any. */
function renderPasskeyPanel(enrolmentOptions: object, count: number, sessionToken: string): string {
  const session = `<input type="hidden" name="session_token" value="${escapeHtml(sessionToken)}" />`;
  const addForm = `<form action="/passkey/enrol" method="post" data-passkey="create" data-options="${escapeHtml(JSON.stringify(enrolmentOptions))}">
          ${session}
          <input type="hidden" name="credential" value="" />
          <button class="btn" type="submit">Add Passkey on This Device</button>
          <div class="hint" role="status"></div>
        </form>`;
  if (count === 0) {
    return `<div style="margin-top:18px;border-top:1px solid #d6deef;padding-top:14px;">
        <strong>Sign with your face or fingerprint</strong>
        <div class="hint">Your device does the check and never sends biometric data to this service.</div>
        ${addForm}
      </div>`;
  }
  return `<details style="margin-top:18px;border-top:1px solid #d6deef;padding-top:14px;">
        <summary>Manage passkeys (${count})</summary>
        ${addForm}
        <form action="/passkey/remove" method="post" data-submit-guard="1">
          ${session}
          <button class="btn" type="submit" data-processing-text="Removing..." style="background:#fff;color:#8d2f25;border:1px solid #efc3bb;">Remove All My Passkeys</button>
        </form>
      </details>`;
}

function renderConfirmPage(
  session: PinSessionState,
  sessionToken: string,
  pinStatus: PinStatus,
  passkeyOptions: object | null,
  passkeyPanel: string,
  message: string,
  workerVersion: string
): string {
  const { expiringSoon, expiresAtEpoch } = pinStatus;
  const formAction = `/pin/complete`;
  const expiryText = expiresAtEpoch ? new Date(expiresAtEpoch * 1000).toISOString() : "n/a";
  const recordTypeLabel = session.ctx.record_type === "issue" ? "Issue" : "Pull Request";
  const warning = expiringSoon
    ? `<p style="background:#fff4e5;border:1px solid #ffd39b;border-radius:10px;padding:10px;color:#7a4a00;">Warning: your QMS signature PIN expires in less than 7 days (expires at ${escapeHtml(expiryText)}).</p>`
    : "";
  const passkeyForm = passkeyOptions
    ? `<form action="/passkey/complete" method="post" data-passkey="get" data-options="${escapeHtml(JSON.stringify(passkeyOptions))}">
          <input type="hidden" name="session_token" value="${escapeHtml(sessionToken)}" />
          <input type="hidden" name="credential" value="" />
          <button class="btn" type="submit">Sign with Passkey</button>
          <div class="hint">Your device checks your face, fingerprint, or device passcode.</div>
          <div class="hint" role="status"></div>
        </form>`
    : "";
  const pinForm = pinStatus.active
    ? `<div class="k">PIN Expiration (UTC)</div><div class="v">${escapeHtml(expiryText)}</div>

        <form action="${escapeHtml(formAction)}" method="post" data-submit-guard="1">
          <input type="hidden" name="session_token" value="${escapeHtml(sessionToken)}" />
          <input type="hidden" name="mode" value="verify" />
          <label for="pin">${passkeyOptions ? "Or enter your 6-digit PIN" : "Enter your 6-digit PIN"}</label>
          <input id="pin" name="pin" type="password" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required />
          <div class="hint">This PIN is your second electronic signature factor for QMS approvals.</div>
          <button class="btn" type="submit" data-processing-text="Verifying...">Verify PIN and Sign</button>
        </form>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Confirm QMS Signature PIN</title>
  <style>
    body { margin: 0; font: 16px/1.45 "Segoe UI", "Avenir Next", sans-serif; background: #f4f8ff; color: #15223a; }
    .wrap { max-width: 760px; margin: 34px auto; padding: 0 16px; }
    .card { background: #fff; border: 1px solid #d6deef; border-radius: 14px; box-shadow: 0 12px 32px rgba(19,36,78,.09); }
    .head { padding: 16px 20px; background: #123260; color: #fff; border-radius: 14px 14px 0 0; }
    .body { padding: 16px 20px; }
    .k { color: #4d5f84; font-size: 13px; margin-top: 8px; }
    .v { overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: #f2f6ff; border: 1px solid #d6deef; border-radius: 8px; padding: 8px; }
    label { display: block; margin-top: 12px; font-weight: 600; }
    input[type="password"] { box-sizing: border-box; width: 100%; margin-top: 6px; padding: 12px; border: 1px solid #b8c6e2; border-radius: 10px; font-size: 16px; letter-spacing: .2em; }
    .hint { color: #5d6f92; font-size: 13px; margin-top: 6px; }
    .btn { margin-top: 14px; border: none; border-radius: 10px; padding: 12px 16px; font-size: 15px; font-weight: 650; background: #0f3d7a; color: #fff; cursor: pointer; }
    .btn[disabled] { opacity: .68; cursor: not-allowed; }
    .link { margin-top: 14px; border: none; padding: 0; background: none; color: #4e5f82; font: inherit; font-weight: 600; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
    .version { margin-top: 14px; color: #5d6f92; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head"><h2>${passkeyOptions ? "Confirm Signature" : "Confirm Signature with PIN"}</h2></div>
      <div class="body">
        ${message}
        ${warning}
        ${renderSignedContent(session)}
        ${passkeyForm}
        ${pinForm}
        <form action="/pin/setup" method="post">
          <input type="hidden" name="session_token" value="${escapeHtml(sessionToken)}" />
          <button class="link" type="submit">${pinStatus.active ? "Forgot your PIN? Set a new one" : "Set a PIN instead"}</button>
        </form>
        ${passkeyPanel}
        <div class="version">Worker version: ${escapeHtml(workerVersion)}</div>
      </div>
    </div>
  </div>
  <script src="/assets/page.js" defer></script>
</body>
</html>`;
}

function renderSuccessPage(input: {
  repo: string;
  pr: string;
  recordType: string;
  hashScope: string;
  hash: string;
  meaning: string;
  role: string;
  signer: string;
  signerFullName: string;
  timestamp: string;
  attestationId: string;
  alreadySigned: boolean;
  statusMessage?: string;
  pinExpiringSoon: boolean;
  repostToken?: string;
  workerVersion: string;
}): string {
  const recordUrl = `https://github.com/${input.repo}/issues/${input.pr}`;
  const recordTypeLabel = input.recordType === "issue" ? "Issue" : "Pull Request";
  const hashScopeLabel = input.hashScope ? input.hashScope.replace(/_/g, " ") : "signature scope";
  const pinWarning = input.pinExpiringSoon
    ? `<p style="background:#fff4e5;border:1px solid #ffd39b;border-radius:10px;padding:10px;color:#7a4a00;">Your signature PIN expires in less than 7 days. Renew it during your next signature flow.</p>`
    : "";
  const statusMessage = input.statusMessage
    ? `<p style="background:#eef5ff;border:1px solid #c9daf8;border-radius:10px;padding:10px;color:#21375f;">${escapeHtml(input.statusMessage)}</p>`
    : "";
  const repostAction = input.alreadySigned && input.repostToken
    ? `<form action="/attestation/repost" method="post" data-submit-guard="1">
        <input type="hidden" name="repost_token" value="${escapeHtml(input.repostToken)}" />
        <button class="btn" type="submit" data-processing-text="Re-posting...">Re-post Existing Attestation</button>
      </form>
      <p style="margin-top:10px;color:#5d6f92;font-size:13px;">Use this only to retrigger downstream automation from the already-recorded signature. It does not create a new signature.</p>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Signature Recorded</title>
  <style>
    body { margin: 0; font: 16px/1.45 "Segoe UI", "Avenir Next", sans-serif; background: #f4f8ff; color: #15223a; }
    .wrap { max-width: 760px; margin: 34px auto; padding: 0 16px; }
    .card { background: #fff; border: 1px solid #d6deef; border-radius: 14px; box-shadow: 0 12px 32px rgba(19,36,78,.09); }
    .head { padding: 16px 20px; background: #123260; color: #fff; border-radius: 14px 14px 0 0; }
    .body { padding: 16px 20px; }
    .k { color: #4d5f84; font-size: 13px; margin-top: 8px; }
    .v { overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: #f2f6ff; border: 1px solid #d6deef; border-radius: 8px; padding: 8px; }
    .btn { margin-top: 14px; border: none; border-radius: 10px; padding: 12px 16px; font-size: 15px; font-weight: 650; background: #0f3d7a; color: #fff; cursor: pointer; }
    .btn[disabled] { opacity: .68; cursor: not-allowed; }
    .version { margin-top: 14px; color: #5d6f92; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    a { color: #1b4ea4; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head">
        <h2>${input.alreadySigned ? "Signature Already Recorded" : "Signature Recorded"}</h2>
      </div>
      <div class="body">
        ${pinWarning}
        ${statusMessage}
        <div class="k">Repository / ${escapeHtml(recordTypeLabel)}</div><div class="v">${escapeHtml(input.repo)} #${escapeHtml(input.pr)}</div>
        <div class="k">Signer</div><div class="v">${escapeHtml(input.signerFullName)} (@${escapeHtml(input.signer)})</div>
        <div class="k">Role / Meaning</div><div class="v">${escapeHtml(input.role)} / ${escapeHtml(input.meaning)}</div>
        <div class="k">Target Hash (${escapeHtml(hashScopeLabel)})</div><div class="v">${escapeHtml(input.hash)}</div>
        <div class="k">Timestamp</div><div class="v">${escapeHtml(input.timestamp)}</div>
        <div class="k">Attestation ID</div><div class="v">${escapeHtml(input.attestationId || "n/a")}</div>
        ${repostAction}
        <p><a href="${escapeHtml(recordUrl)}" rel="noreferrer">Open ${escapeHtml(recordTypeLabel)}</a></p>
        <div class="version">Worker version: ${escapeHtml(input.workerVersion)}</div>
      </div>
    </div>
  </div>
  <script src="/assets/page.js" defer></script>
</body>
</html>`;
}

function renderErrorPage(input: ErrorPresentation, workerVersion: string): string {
  const nextSteps = input.nextSteps
    .map((step) => `<li>${escapeHtml(step)}</li>`)
    .join("");
  const detailsBlock = input.technicalDetails
    ? `<details><summary>Technical details</summary><pre>${escapeHtml(input.technicalDetails)}</pre></details>`
    : "";
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(input.title)}</title>
  <style>
    :root {
      --bg: #fff5f2;
      --card: #fffdfc;
      --ink: #402021;
      --muted: #7d5757;
      --line: #efc3bb;
      --accent: #8d2f25;
      --accent-soft: #fee3dd;
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: radial-gradient(circle at top, #fffefd 0%, var(--bg) 62%, #f7e3de 100%); color: var(--ink); font: 16px/1.5 "Segoe UI", "Avenir Next", "Helvetica Neue", sans-serif; }
    .wrap { max-width: 860px; margin: 40px auto; padding: 0 18px; }
    .card { border: 1px solid var(--line); border-radius: 18px; background: var(--card); box-shadow: 0 18px 40px rgba(95, 30, 23, 0.08); overflow: hidden; }
    .head { padding: 22px 24px 18px; background: linear-gradient(135deg, #fff0ec, #ffe3dd); border-bottom: 1px solid var(--line); }
    .eyebrow { display: inline-block; margin-bottom: 8px; padding: 5px 9px; border-radius: 999px; background: rgba(141, 47, 37, 0.10); color: var(--accent); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .08em; }
    h1 { margin: 0; font-size: 28px; line-height: 1.15; letter-spacing: -0.02em; }
    .summary { margin: 10px 0 0; color: var(--muted); font-size: 17px; }
    .body { padding: 22px 24px 24px; }
    h2 { margin: 0 0 10px; font-size: 15px; text-transform: uppercase; letter-spacing: .06em; color: var(--accent); }
    ul { margin: 0; padding-left: 20px; }
    li + li { margin-top: 8px; }
    details { margin-top: 18px; border: 1px solid var(--line); border-radius: 12px; background: #fff7f5; overflow: hidden; }
    summary { cursor: pointer; padding: 12px 14px; font-weight: 650; }
    pre { margin: 0; padding: 0 14px 14px; white-space: pre-wrap; word-break: break-word; color: #5b2f2b; font: 13px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    .foot { margin-top: 20px; color: var(--muted); font-size: 12px; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head">
        <div class="eyebrow">QMS Signature</div>
        <h1>${escapeHtml(input.title)}</h1>
        <p class="summary">${escapeHtml(input.summary)}</p>
      </div>
      <div class="body">
        <h2>What To Do Next</h2>
        <ul>${nextSteps}</ul>
        ${detailsBlock}
        <div class="foot">Worker version: ${escapeHtml(workerVersion)}</div>
      </div>
    </div>
  </div>
</body>
</html>`;
}
