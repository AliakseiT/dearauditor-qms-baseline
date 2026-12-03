# Agent skills

Skills for AI coding agents (Claude Code, Codex, and other agents that read
`SKILL.md` folders). They help people who build software with agents apply parts
of this baseline without adopting the full QMS first.

| Skill | Use it when |
|---|---|
| [medical-device-self-check](medical-device-self-check/) | You are building or sharing a health-related app or agent and need to know whether it is likely a medical device, what to change, and what to record. |

## Install

Each skill folder has a README with a one-line install command. Copy the whole
skill folder, not only `SKILL.md`; the skill reads the files in `references/`
and `assets/` next to it.

## Checking a change

Test cases and source lists live outside the skill folders, so they are not
copied into users' projects:

- `maintenance/<skill>/cases.md`: scenarios with expected answers. Run the
  skill on each after a change and compare.
- `maintenance/<skill>/sources.md`: the texts used and which passages were
  checked word by word against them.

## Status and licence

Screening aids, not regulatory advice. They are not controlled documents of this
baseline and are not part of the `QMS-*` releases. Narrative content is licensed
under CC BY-SA 4.0, as described in [LICENSE](../LICENSE).
