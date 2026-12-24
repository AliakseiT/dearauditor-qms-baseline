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
}

/** What people read in the security log issue, after the name of the signer. Empty: only in the platform log. */
export const EVENT_TEXTS = {
  pin_failed: "",
  pin_paused: "entered a wrong PIN 5 times. PIN entry is paused for 15 minutes.",
  pin_set: "set a new signature PIN.",
  passkey_failed: "",
  passkey_added: "added a passkey.",
  passkeys_removed: "removed all their passkeys.",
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
    `@${event.user_id} ${EVENT_TEXTS[event.event]}`,
    "",
    "If this was not expected, tell the QMS administrator now.",
    "",
    "<!-- QMS_SECURITY_EVENT_V1 -->",
    "```json",
    JSON.stringify(event, null, 2),
    "```",
  ].join("\n");
}
