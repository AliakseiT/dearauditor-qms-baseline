# Medical device self-check

Checks whether a health app, agent, or AI tool is likely a medical device under
EU law before you share it, and drafts a short record of the answer. A
screening aid, not regulatory advice.

## Install

Run this in your project folder. It copies only this skill folder into
`.claude/skills/`:

```bash
mkdir -p .claude/skills && curl -sL https://github.com/AliakseiT/dearauditor-qms-baseline/archive/refs/heads/main.tar.gz | tar -xz -C .claude/skills --strip-components=2 dearauditor-qms-baseline-main/skills/medical-device-self-check
```

For Codex, use `~/.codex/skills` instead of `.claude/skills` and start a new
session. For other assistants, put the folder wherever they read skills from.
Keep the whole folder: `SKILL.md` reads the files in `references/` and
`assets/`.

Then ask: "Is this app a medical device if I share it?" If you have no code
yet, describe your idea instead.

## Feedback

Open an issue in
[dearauditor-qms-baseline](https://github.com/AliakseiT/dearauditor-qms-baseline/issues)
with the scenario, the answer you got, and what you think is wrong. Test cases
and the list of checked sources are in
[../maintenance/medical-device-self-check](../maintenance/medical-device-self-check/).
