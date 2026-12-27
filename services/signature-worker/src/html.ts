/** Building blocks of the pages after the GitHub login. */

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface PageMessage {
  /** Something that worked. */
  notice?: string;
  /** Something the person has to correct. */
  problem?: string;
}

export function renderMessage({ notice, problem }: PageMessage): string {
  if (problem) {
    return `<p role="alert" style="background:#fdecea;border:1px solid #efc3bb;border-radius:10px;padding:10px;color:#8d2f25;">${escapeHtml(problem)}</p>`;
  }
  return notice
    ? `<p role="status" style="background:#eaf7ee;border:1px solid #b9dfc4;border-radius:10px;padding:10px;color:#1d5b31;">${escapeHtml(notice)}</p>`
    : "";
}

export function hiddenInputs(values: Record<string, string>): string {
  return Object.entries(values)
    .map(([name, value]) => `<input type="hidden" name="${escapeHtml(name)}" value="${escapeHtml(value)}" />`)
    .join("");
}

/** A form that asks the device for a passkey before it is sent. See page-script.ts. */
export function renderPasskeyForm(input: {
  action: string;
  kind: "create" | "get";
  options: object;
  button: string;
  sessionToken: string;
  hint?: string;
}): string {
  return `<form action="${input.action}" method="post" data-passkey="${input.kind}" data-options="${escapeHtml(JSON.stringify(input.options))}">
          ${hiddenInputs({ session_token: input.sessionToken, credential: "" })}
          <button class="btn" type="submit">${escapeHtml(input.button)}</button>
          ${input.hint ? `<div class="hint">${escapeHtml(input.hint)}</div>` : ""}
          <div class="hint" role="status"></div>
        </form>`;
}

/** Rows of labels and values. */
export function renderFacts(rows: string[][]): string {
  return rows
    .map(([label, value]) => `<div class="k">${escapeHtml(label)}</div><div class="v">${escapeHtml(value)}</div>`)
    .join("\n        ");
}

export function renderPage(title: string, content: string, workerVersion: string): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    body { margin: 0; font: 16px/1.45 "Segoe UI", "Avenir Next", sans-serif; background: #f4f8ff; color: #15223a; }
    .wrap { max-width: 760px; margin: 34px auto; padding: 0 16px; }
    .card { background: #fff; border: 1px solid #d6deef; border-radius: 14px; box-shadow: 0 12px 32px rgba(19,36,78,.09); }
    .head { padding: 16px 20px; background: #123260; color: #fff; border-radius: 14px 14px 0 0; }
    .head h2 { margin: 0; }
    .body { padding: 16px 20px; }
    .k { color: #4d5f84; font-size: 13px; margin-top: 8px; }
    .v { overflow-wrap: anywhere; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 13px; background: #f2f6ff; border: 1px solid #d6deef; border-radius: 8px; padding: 8px; }
    .code { font: 700 30px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; letter-spacing: .08em; text-align: center; background: #eef5ff; border: 1px solid #c9daf8; border-radius: 10px; padding: 16px; margin: 14px 0; }
    label { display: block; margin-top: 12px; font-weight: 600; }
    label.check { font-weight: 400; }
    label.check input { margin-right: 8px; }
    input[type="text"], select { box-sizing: border-box; width: 100%; margin-top: 6px; padding: 12px; border: 1px solid #b8c6e2; border-radius: 10px; font: inherit; background: #fff; color: inherit; }
    .hint { color: #5d6f92; font-size: 13px; margin-top: 6px; }
    .btn { margin-top: 14px; border: none; border-radius: 10px; padding: 12px 16px; font-size: 15px; font-weight: 650; background: #0f3d7a; color: #fff; cursor: pointer; }
    .btn[disabled] { opacity: .68; cursor: not-allowed; }
    details { margin-top: 18px; border-top: 1px solid #d6deef; padding-top: 14px; }
    summary { cursor: pointer; color: #4e5f82; font-weight: 600; }
    .version { margin-top: 14px; color: #5d6f92; font-size: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
    a { color: #1b4ea4; }
  </style>
</head>
<body>
  <div class="wrap">
    <div class="card">
      <div class="head"><h2>${escapeHtml(title)}</h2></div>
      <div class="body">
        ${content}
        <div class="version">Worker version: ${escapeHtml(workerVersion)}</div>
      </div>
    </div>
  </div>
  <script src="/assets/page.js" defer></script>
</body>
</html>`;
}
