/**
 * Security events: failed confirmations, and changes to a signer's PIN or
 * passkeys. Every event is one JSON line in the log of the hosting platform.
 * Events with a text also go to the GitHub issue that the repository names as
 * its `security_log`, where GitHub notifies the people who follow the issue.
 */
export interface SecurityEvent {
  event: keyof typeof EVENT_TEXTS;
  repository: string;
  record_number?: number;
  user_id: string;
  actor_id: number;
  /** The person who did this for the signer. */
  issued_by?: string;
}

/** What people read in the security log issue, after the name of the signer. {by} is who did it for them. Empty: only in the platform log. */
export const EVENT_TEXTS = {
  pin_failed: "",
  pin_paused: "entered a wrong PIN 5 times. PIN entry is paused for 15 minutes.",
  pin_set: "set a new signature PIN.",
  passkey_failed: "",
  passkey_added: "added a passkey.",
  passkeys_removed: "removed all their passkeys.",
  passkeys_revoked: "can no longer sign with earlier passkeys. {by} removed them.",
  setup_code_issued: "got a setup code for a passkey from {by}.",
  setup_code_failed: "",
  setup_code_paused: "entered a wrong setup code 5 times. Entry is paused for 15 minutes.",
  account_mismatch: "tried to sign, but this GitHub account is not the one in the signer registry. Someone else may have taken over the login.",
} as const;

const ISSUE = /^([\w.-]+\/[\w.-]+)#(\d+)$/;

/** Splits the `security_log` setting, such as "acme/qms-security#1". */
export function parseIssue(setting: string): { repo: string; number: string } {
  const match = setting.match(ISSUE);
  if (!match) throw new Error('security_log in matrices/signature_trust.json must look like "owner/repo#1".');
  return { repo: match[1], number: match[2] };
}

export function formatEvent(event: SecurityEvent & { time: string; service_version: string }): string {
  return [
    `@${event.user_id} ${EVENT_TEXTS[event.event].replace("{by}", `@${event.issued_by}`)}`,
    "",
    "If this was not expected, tell the QMS administrator now.",
    "",
    "<!-- QMS_SECURITY_EVENT_V1 -->",
    "```json",
    JSON.stringify(event, null, 2),
    "```",
  ].join("\n");
}
