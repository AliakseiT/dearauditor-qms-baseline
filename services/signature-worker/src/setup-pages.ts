import { escapeHtml, hiddenInputs, renderFacts, renderMessage, renderPage, renderPasskeyForm, type PageMessage } from "./html.ts";

/** The pages of strict mode: the signing page, and the setup of passkeys with one-time codes. */

export interface CodeTarget {
  login: string;
  id: number;
  fullName: string;
}

/** A setup code that a signer is about to create. */
export interface CodeOrder {
  target: CodeTarget;
  /** For another device of the signer's own. */
  is_own: boolean;
  /** Ends the target's current passkeys, for a lost device. */
  remove_passkeys: boolean;
}

interface Page {
  message?: PageMessage;
  workerVersion: string;
}

export function renderStrictConfirmPage(
  input: Page & { sessionToken: string; options: object; facts: string[][]; repo: string; endsSoon: string }
): string {
  const renewal = input.endsSoon
    ? `<p class="hint">Your passkey ends on ${escapeHtml(input.endsSoon)}. <a href="/setup?repo=${encodeURIComponent(input.repo)}">Create a setup code</a> before then to replace it.</p>`
    : "";
  return renderPage("Confirm Signature", `
        ${renderMessage(input.message || {})}
        ${renderFacts(input.facts)}
        ${renderPasskeyForm({
          action: "/passkey/complete", kind: "get", options: input.options, button: "Sign with Passkey", sessionToken: input.sessionToken,
          hint: "Your device checks your face, fingerprint, or device passcode.",
        })}
        ${renewal}
        <details><summary>Add this device</summary>
          <p>If this device has no passkey of yours yet, open the <a href="/setup?repo=${encodeURIComponent(input.repo)}">setup page</a> on one that has, and create a code there.</p>
          ${renderCodeForm(input.sessionToken)}
        </details>`, input.workerVersion);
}

/** First the setup code, then the passkey. `options` is null until the code was accepted. */
export function renderNewPasskeyPage(
  input: Page & { sessionToken: string; options: object | null; issuers: string[]; facts: string[][] }
): string {
  const issuers = input.issuers.map((login) => `@${login}`).join(", ");
  const step = input.options
    ? `<p>Now create your passkey on this device. You confirm every signature with it.</p>
        ${renderPasskeyForm({
          action: "/passkey/enrol", kind: "create", options: input.options, button: "Create Passkey", sessionToken: input.sessionToken,
          hint: "Your device checks your face, fingerprint, or device passcode, and never sends biometric data to this service.",
        })}`
    : `<p>To sign, you need a passkey on this device. A setup code makes sure that only you can add it.</p>
        ${renderCodeForm(input.sessionToken, issuers ? `No code yet? Ask ${issuers}, in person or on a video call.` : "No code yet? Ask your QMS administrator.")}`;
  return renderPage("Set Up Your Passkey", `
        ${renderMessage(input.message || {})}
        ${step}
        ${renderFacts(input.facts)}`, input.workerVersion);
}

function renderCodeForm(sessionToken: string, hint = ""): string {
  return `<form action="/setup/code" method="post" data-submit-guard="1">
          ${hiddenInputs({ session_token: sessionToken })}
          <label for="setup_code">Setup code</label>
          <input id="setup_code" name="setup_code" type="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX" required />
          ${hint ? `<div class="hint">${escapeHtml(hint)}</div>` : ""}
          <button class="btn" type="submit" data-processing-text="Checking...">Continue</button>
        </form>`;
}

export function renderSetupStartPage(repo: string, workerVersion: string): string {
  return renderPage("Passkey Setup", `
        <p>Add your passkey for <strong>${escapeHtml(repo)}</strong>, or create a setup code.</p>
        <form action="/setup/start" method="post" data-submit-guard="1">
          ${hiddenInputs({ repo })}
          <button class="btn" type="submit" data-processing-text="Opening GitHub...">Continue with GitHub</button>
        </form>`, workerVersion);
}

/** For a signer with a passkey: creates codes for other devices, and for other people if they are an issuer. */
export function renderSetupPage(input: Page & { sessionToken: string; targets: CodeTarget[]; login: string; facts: string[][] }): string {
  const others = input.targets.filter(({ login }) => login !== input.login);
  const session = hiddenInputs({ session_token: input.sessionToken });
  const forOthers = `<h3>Code for another person</h3>
        <form action="/setup/order" method="post">
          ${session}
          <label for="target">Signer</label>
          <select id="target" name="target" required>
            <option value="">Choose a signer</option>
            ${others.map(({ login, fullName }) => `<option value="${escapeHtml(login)}">${escapeHtml(fullName)} (@${escapeHtml(login)})</option>`).join("")}
          </select>
          <label class="check"><input type="checkbox" name="identity_checked" value="yes" required />I checked who this person is, in person or on a video call.</label>
          <label class="check"><input type="checkbox" name="remove_passkeys" value="yes" />Their device is lost: end their current passkeys now.</label>
          <button class="btn" type="submit">Create Code for Signer</button>
        </form>`;
  return renderPage("Passkey Setup", `
        ${renderMessage(input.message || {})}
        ${renderFacts(input.facts)}
        <h3>Code for another device of yours</h3>
        <form action="/setup/order" method="post">
          ${session}
          ${hiddenInputs({ target: input.login })}
          <div class="hint">You also use this to replace a passkey that ends soon.</div>
          <button class="btn" type="submit">Create Code for Me</button>
        </form>
        ${others.length > 0 ? forOthers : ""}
        <details><summary>I have a code for this device</summary>
          ${renderCodeForm(input.sessionToken)}
        </details>`, input.workerVersion);
}

export function renderOrderPage(input: Page & { sessionToken: string; options: object; order: CodeOrder }): string {
  const { target, is_own, remove_passkeys } = input.order;
  const name = `${target.fullName} (@${target.login})`;
  return renderPage("Confirm Setup Code", `
        <p>${is_own ? "You create a code to add a passkey on another device of yours." : `You confirm that you checked who <strong>${escapeHtml(name)}</strong> is. The code lets them add a passkey, and sign with it.`}</p>
        ${remove_passkeys ? "<p>Their current passkeys end now.</p>" : ""}
        ${renderPasskeyForm({ action: "/setup/issue", kind: "get", options: input.options, button: "Confirm with Passkey", sessionToken: input.sessionToken })}`, input.workerVersion);
}

export function renderCodePage(input: Page & { code: string; order: CodeOrder; setupUrl: string }): string {
  const { target, is_own } = input.order;
  return renderPage("Setup Code", `
        <div class="code">${escapeHtml(input.code)}</div>
        <p>${is_own ? "Enter it on your other device" : `Tell it to ${escapeHtml(target.fullName)} directly. They enter it when they sign, or`} at <a href="${escapeHtml(input.setupUrl)}">${escapeHtml(input.setupUrl)}</a>.</p>
        <p class="hint">It works once, only for @${escapeHtml(target.login)}, for 72 hours. It is not shown again.</p>`, input.workerVersion);
}
