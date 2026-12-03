# Agent skills

Skills for AI coding agents (Claude Code, Codex, and other agents that read
`SKILL.md` folders). They help people who build software with agents apply parts
of this baseline without adopting the full QMS first.

| Skill | Use it when |
|---|---|
| [medical-device-self-check](medical-device-self-check/SKILL.md) | You are building or sharing a health-related app or agent and need to know whether it is likely a medical device, what to change, and what to record. |

## Install

Claude Code, for one project:

```bash
mkdir -p .claude/skills
cp -r path/to/dearauditor-qms-baseline/skills/medical-device-self-check .claude/skills/
```

For all your projects, copy it to `~/.claude/skills/` instead.

Codex: copy the whole folder to `~/.codex/skills/medical-device-self-check/`,
then start a new session.

Other agents: copy the whole folder, not only `SKILL.md`. The skill reads the
files in `references/` and `assets/` next to it.

Then ask the agent, for example: "Is this app a medical device if I share it?"

## Checking a change

Each skill has a `tests/cases.md` file with scenarios and expected answers, and
a `references/sources.md` file that lists the texts used and which passages were
checked against them.

## Status and licence

Screening aids, not regulatory advice. They are not controlled documents of this
baseline and are not part of the `QMS-*` releases. Narrative content is licensed
under CC BY-SA 4.0, as described in [LICENSE](../LICENSE).
