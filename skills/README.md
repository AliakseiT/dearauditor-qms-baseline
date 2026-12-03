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

For all your projects, copy it to `~/.claude/skills/` instead. Other agents:
copy the folder to the agent's skills directory, or point the agent at
`SKILL.md`.

Then ask the agent, for example: "Is this app a medical device if I share it?"

## Status and licence

Screening aids, not regulatory advice. They are not controlled documents of this
baseline and are not part of the `QMS-*` releases. Narrative content is licensed
under CC BY-SA 4.0, as described in [LICENSE](../LICENSE).
