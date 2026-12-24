import { TrustedKeys, type TrustedSigningKey } from "./attestation.ts";
import { sha256 } from "./webauthn.ts";

/**
 * Reads signature requests and attestations from the comments of a record.
 *
 * .github/scripts/signature-evidence.js applies the same rules in the workflows,
 * and .github/scripts/signature-cases.js tests both: a signature that this
 * service calls "recorded" must be one that the workflows count.
 */

export interface IssueComment {
  id: number;
  html_url: string;
  body?: string;
  created_at?: string;
  updated_at?: string;
  user?: { login?: string; type?: string };
  performed_via_github_app?: { id?: number; client_id?: string } | null;
}

/** The entry of one repository in matrices/signature_trust.json. */
export interface RepositoryTrust {
  former_names?: string[];
  /** Apps that posted requests and attestations before the current one. */
  former_apps?: Array<{ app_id: string | number; valid_until: string }>;
  pinned_comments?: Record<string, string>;
  signing_keys?: TrustedSigningKey[];
  /** Issue that gets security events as comments, such as "acme/qms-security#1". */
  security_log?: string;
  strict_mode?: StrictMode;
}

/** Signatures only with a passkey that was set up with a one-time code. Off unless a repository has this entry. */
export interface StrictMode {
  /** From this time on, only signatures made in strict mode count. */
  from: string;
  /** Signers who may give setup codes to others after checking who they are. */
  setup_code_issuers?: string[];
  /** SHA-256 of a long random code by login, for a signer who has nobody to get a code from yet. */
  first_setup_codes?: Record<string, string>;
}

export interface SignerProfile {
  full_name?: string;
  job_title?: string;
  github_id?: number;
}

export interface SignatureRequestSigner {
  signer: string;
  role: string;
  signature_index: string;
}

export interface SignatureRequest {
  commentId: number;
  commentUrl: string;
  hash: string;
  hashScope: string;
  recordType: string;
  meaning: string;
  roles: string[];
  eligibleSigners: string[];
  requiredSignatures: string;
  signerRequests: SignatureRequestSigner[];
  /** The structured block of the comment, with the fields that only some records have. */
  context: Record<string, unknown>;
}

export interface Attestation {
  attestation_id: string;
  user_id: string;
  signer_role: string;
  comment_body: string;
  comment_url: string;
}

interface ReaderOptions {
  repository: string;
  appId: string;
  /** Names of further GitHub Apps, separated by commas, spaces, or line breaks. */
  botLogins: string;
  trust: RepositoryTrust;
  registry: Record<string, SignerProfile>;
}

const REQUEST_MARKERS = [
  "<!-- signature-request -->",
  "<!-- signature-native-signature-request -->",
  "<!-- part11-signature-request -->",
  "<!-- part11-native-signature-request -->",
];
const ATTESTATION_MARKERS = [
  "<!-- SIGNATURE_ATTESTATION_V1 -->",
  "<!-- PART11_ATTESTATION_V1 -->",
  "<!-- signature-native-attestation -->",
  "<!-- part11-native-attestation -->",
];

export class EvidenceReader {
  /** The current name of the repository first, then former ones. */
  readonly repositoryNames: string[];
  readonly keys: TrustedKeys;
  readonly strictMode: StrictMode | null;
  readonly #strictSince: number;
  readonly #options: ReaderOptions;
  readonly #botLogins: Set<string>;

  private constructor(options: ReaderOptions, keys: TrustedKeys) {
    this.#options = options;
    this.#botLogins = parseBotLogins(options.botLogins);
    this.repositoryNames = [options.repository, ...(options.trust.former_names || [])];
    this.keys = keys;
    this.strictMode = options.trust.strict_mode || null;
    this.#strictSince = this.strictMode ? Date.parse(this.strictMode.from) : Infinity;
    if ((options.trust.former_apps || []).some((app) => !lower(app.app_id) || !Date.parse(app.valid_until))) {
      throw new Error("matrices/signature_trust.json: every entry of former_apps needs app_id and valid_until.");
    }
    // Without the service's signature, the mode of an attestation would be only a claim.
    if (this.strictMode && !(this.#strictSince >= 0 && keys.isRequiredAt(this.#strictSince))) {
      throw new Error("matrices/signature_trust.json: strict_mode needs a valid 'from' and a signing key from that time on.");
    }
  }

  static async open(options: ReaderOptions): Promise<EvidenceReader> {
    return new EvidenceReader(options, await TrustedKeys.read(options.trust.signing_keys));
  }

  isStrictAt(time: number): boolean {
    return time >= this.#strictSince;
  }

  /** Registered signers whose GitHub account is known, by login. */
  signersWithAccount(): Array<{ login: string; id: number; fullName: string }> {
    return Object.entries(this.#options.registry)
      .filter(([, profile]) => profile.github_id && profile.full_name)
      .map(([login, profile]) => ({ login: lower(login), id: Number(profile.github_id), fullName: String(profile.full_name) }));
  }

  signerProfile(login: string): SignerProfile | null {
    const entry = Object.entries(this.#options.registry).find(([name]) => lower(name) === lower(login));
    return entry ? entry[1] : null;
  }

  /** The latest signature request. An older one does not take the place of one that was edited. */
  async latestRequest(comments: IssueComment[]): Promise<SignatureRequest> {
    const requests: IssueComment[] = [];
    for (const comment of comments) {
      if (hasMarker(comment, REQUEST_MARKERS) && (this.#isPostedByApp(comment) || (await this.#isPinned(comment)))) requests.push(comment);
    }
    const latest = requests.sort(byCreation).pop();
    if (!latest) throw new Error("No signature request comment found on this record.");
    if (isEdited(latest) && !(await this.#isPinned(latest))) {
      throw new Error(`The signature request was edited after it was posted: ${latest.html_url}`);
    }
    return parseRequest(latest);
  }

  /** Valid signatures for the request, by signer. The first one of each signer counts. */
  async signatures(comments: IssueComment[], request: SignatureRequest, recordNumber: number): Promise<Map<string, Attestation>> {
    const bySigner = new Map<string, Attestation>();
    for (const comment of comments.filter((c) => hasMarker(c, ATTESTATION_MARKERS)).sort(byCreation)) {
      const payload = await this.#readAttestation(comment);
      if (!payload || !this.#belongsTo(payload, request, recordNumber)) continue;
      const signer = lower(payload.user_id || payload.actor_login);
      if (!(await this.#isPinned(comment))) {
        const account = this.signerProfile(signer)?.github_id;
        if (account && account !== Number(payload.actor_id)) continue;
        if (this.isStrictAt(Date.parse(comment.created_at || "")) && !(account && isStrictSignature(payload))) continue;
      }
      if (bySigner.has(signer)) continue;
      bySigner.set(signer, {
        attestation_id: String(payload.attestation_id || payload.attestation_sha256 || ""),
        user_id: signer,
        signer_role: lower(payload.signer_role),
        comment_body: comment.body || "",
        comment_url: String(comment.html_url || ""),
      });
    }
    return bySigner;
  }

  /** The signed content of a trusted comment, or null. */
  async #readAttestation(comment: IssueComment): Promise<Record<string, unknown> | null> {
    const body = comment.body || "";
    const pinned = await this.#isPinned(comment);
    if (!pinned && (!this.#isPostedByApp(comment) || isEdited(comment))) return null;
    const time = Date.parse(comment.created_at || "");
    if (pinned || !this.keys.isRequiredAt(time)) return parseJson(body.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1]);
    const jws = body.match(/<!-- SIGNATURE_JWS_V1\s+([\w.-]+)\s*-->/)?.[1];
    return jws ? parseJson((await this.keys.verify(jws, time)) || undefined) : null;
  }

  #belongsTo(payload: Record<string, unknown>, request: SignatureRequest, recordNumber: number): boolean {
    return (
      this.repositoryNames.some((name) => lower(name) === lower(payload.repository)) &&
      Number(payload.record_number || payload.pr_number) === recordNumber &&
      lower(payload.target_hash || payload.commit_hash) === request.hash &&
      String(payload.meaning_of_signature || "") === request.meaning &&
      isRequestedSigner(lower(payload.user_id || payload.actor_login), lower(payload.signer_role), request)
    );
  }

  /**
   * Anyone can comment on a public repository, so only comments of the QMS
   * GitHub App count: the app this service runs as, or one that is named in the
   * configuration because the workflows use another app.
   */
  #isPostedByApp(comment: IssueComment): boolean {
    // GitHub also names an app when a person acts through it.
    if (comment.user?.type !== "Bot") return false;
    const app = comment.performed_via_github_app;
    if (app && [lower(app.id), lower(app.client_id)].includes(lower(this.#options.appId))) return true;
    const isFormerApp = (this.#options.trust.former_apps || []).some((former) =>
      lower(former.app_id) === lower(app?.id) && Date.parse(comment.created_at || "") < Date.parse(former.valid_until));
    return isFormerApp || this.#botLogins.has(lower(comment.user.login));
  }

  /** Genuine comments from before the app, listed one by one in the trust file. */
  async #isPinned(comment: IssueComment): Promise<boolean> {
    const pin = this.#options.trust.pinned_comments?.[String(comment.id)];
    return Boolean(pin) && pin === (await sha256Hex(comment.body || ""));
  }
}

export async function sha256Hex(text: string): Promise<string> {
  const digest = await sha256(new TextEncoder().encode(text));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

function isStrictSignature(payload: Record<string, unknown>): boolean {
  const passkey = payload.passkey as { user_verified?: unknown } | undefined;
  return payload.policy === "strict" && passkey?.user_verified === true;
}

/** Everyone with write access can edit the app's comments, so an edited one proves nothing. */
function isEdited(comment: IssueComment): boolean {
  return comment.updated_at !== comment.created_at;
}

function isRequestedSigner(login: string, role: string, request: SignatureRequest): boolean {
  if (!login) return false;
  if (request.signerRequests.length > 0) {
    return request.signerRequests.some((slot) => slot.signer === login && lower(slot.role) === role);
  }
  return request.eligibleSigners.includes(login) && request.roles.map(lower).includes(role);
}

/** App logins, always with the "[bot]" ending that no person's login can have. */
function parseBotLogins(raw: string): Set<string> {
  return new Set(
    raw
      .split(/[\s,;]+/)
      .map((login) => lower(login.replace(/^@+/, "").replace(/\[bot\]$/i, "")))
      .filter(Boolean)
      .map((slug) => `${slug}[bot]`)
  );
}

function parseRequest(comment: IssueComment): SignatureRequest {
  const body = comment.body || "";
  const context = parseJson(body.match(/<!--\s*SIGNATURE_REQUEST_CONTEXT_V1\s*([\s\S]*?)-->/i)?.[1]) || {};
  const structured = parseStructuredContext(context);
  const roles = (structured?.signers.map((x) => x.role).filter(Boolean).join(", ") ||
    extractOne(body, /Designated signatory role\(s\):\s*\*\*([^*]+)\*\*/i, "signer roles"))
    .split(/[;,]/)
    .map((x) => x.trim())
    .filter(Boolean);
  const eligible = structured?.signers.map((x) => `@${x.signer}`).join(", ") ||
    extractOne(body, /Eligible signers:\s*\*\*([^*]+)\*\*/i, "eligible signers");
  return {
    commentId: Number(comment.id),
    commentUrl: String(comment.html_url || ""),
    hash: structured?.hash || extractOne(body, /Target hash \([^)]+\):\s*`([a-f0-9]{64})`/i, "target hash"),
    hashScope: structured?.hash_scope || "signature_scope",
    recordType: structured?.record_type || "pull_request",
    meaning: structured?.meaning || extractOne(body, /Meaning of signature:\s*\*\*([^*]+)\*\*/i, "meaning of signature"),
    roles,
    eligibleSigners: Array.from(eligible.matchAll(/@([A-Za-z0-9-]+)/g), (m) => m[1].toLowerCase()),
    requiredSignatures: structured?.required_signatures || body.match(/Required signatures:\s*\*\*([0-9]+)\*\*/i)?.[1] || "1",
    signerRequests: structured?.signers.length ? structured.signers : parseSignerList(body, roles),
    context,
  };
}

function parseSignerList(body: string, fallbackRoles: string[]): SignatureRequestSigner[] {
  return Array.from(body.matchAll(/^- @([A-Za-z0-9-]+)(?: \(([^)]+)\))?: /gm), (match, index) => ({
    signer: match[1].toLowerCase(),
    role: String(match[2] || fallbackRoles[index] || fallbackRoles[0] || "").trim(),
    signature_index: String(index + 1),
  }));
}

function parseStructuredContext(context: Record<string, unknown>) {
  const hash = lower(context.hash);
  const meaning = String(context.meaning || "").trim();
  const requiredSignatures = String(context.required_signatures || "1").trim();
  if (!/^[a-f0-9]{64}$/.test(hash) || !meaning || !/^\d+$/.test(requiredSignatures)) return null;
  const signers = Array.isArray(context.signers) ? context.signers : [];
  return {
    hash,
    hash_scope: lower(context.hash_scope) || "signature_scope",
    record_type: lower(context.record_type) || "pull_request",
    meaning,
    required_signatures: requiredSignatures,
    signers: signers
      .map((entry, index) => ({
        signer: lower(entry?.signer),
        role: String(entry?.role || "").trim(),
        signature_index: String(entry?.signature_index || index + 1).trim(),
      }))
      .filter((entry) => entry.signer),
  };
}

function hasMarker(comment: IssueComment, markers: string[]): boolean {
  return markers.some((marker) => (comment.body || "").includes(marker));
}

function byCreation(a: IssueComment, b: IssueComment): number {
  return Date.parse(a.created_at || "") - Date.parse(b.created_at || "");
}

function parseJson(text: string | undefined): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(String(text).trim());
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function extractOne(body: string, re: RegExp, label: string): string {
  const match = body.match(re);
  if (!match || !match[1]) throw new Error(`Unable to parse ${label} from signature request comment.`);
  return match[1].trim();
}

function lower(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}
