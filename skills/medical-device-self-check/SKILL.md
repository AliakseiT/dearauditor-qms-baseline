---
name: medical-device-self-check
description: Check whether a health-related app, agent, or AI tool is likely a medical device before it is shared, and record the answer. Use when the project touches symptoms, diagnoses, medications or doses, lab or vital-sign values, mental health, risk scores, triage, or care decisions; when the user plans to share, publish, or sell a health tool; or when the user asks "is this a medical device", "do I need CE marking", "is this SaMD", or "can I share this app".
---

# Medical device self-check

This skill helps a builder answer one question early: **once shared, is this
software a medical device?** It reads the project, sorts each feature, flags
wording that changes the answer, writes two short records into the repository,
and names the realistic paths forward.

It is a screening aid, not regulatory advice and not a classification decision.
Say so once, near the start of your answer, then get on with the work.

## The control question

Ask it for the product as a whole and again for every feature:

> **Once you share it, does it tell anyone something about a specific person's
> health that they are meant to act on?**

The three parts map to the legal tests (details in
[references/legal-tests.md](references/legal-tests.md)):

| Part | Legal test |
|---|---|
| "once you share it" | Placing on the market or putting into service. Free of charge still counts. Building it for yourself does not. |
| "a specific person's health" | An individual patient. The patient may be someone other than the user: a child, a parent, a client, a patient of a clinician. General information about a condition is not about a specific person. |
| "meant to act on" | A medical purpose: diagnosis, prevention, monitoring, prediction, prognosis, treatment, or alleviation of disease, injury, or disability. |

A "yes" to all three parts means the feature is likely device software. The
person or organisation that shares it is then its manufacturer.

## Workflow

### 1. Read before asking

Read what the project already says about itself. Look at:

- `README*`, landing-page or store text, `docs/`, release notes;
- UI strings, onboarding screens, notifications, email templates;
- LLM system prompts, tool descriptions, and output templates;
- data models and integrations (wearables, lab imports, EHR/FHIR, glucose meters).

Note every place the project states or implies a purpose. Intended purpose is
judged from labelling, instructions, promotional material, and how the software
behaves, not from a disclaimer.

### 2. Ask only what the code cannot tell you

Ask at most these, in one message, and skip any the repository already answers:

1. Who will use it, and about whom (self, family member, patients)?
2. Who gets it: only you, a closed group, the public, a clinic?
3. Where: EU, Switzerland, UK, US, elsewhere?
4. Free or paid, and is anyone (company, foundation, clinic) behind it?
5. Do you intend to keep any feature that interprets health data or suggests actions?

### 3. Sort every feature

Build a table with one row per feature or agent tool:

| Feature | What it outputs | About a specific person? | Meant to act on, for a medical purpose? | Verdict | Why |
|---|---|---|---|---|---|

Verdicts: **not a device**, **device**, **borderline**. Use the patterns in
[references/feature-patterns.md](references/feature-patterns.md). Rules of thumb:

- Storing, displaying, sending, and simple search of health data are not device
  functions on their own.
- Output that interprets, calculates, scores, ranks, predicts, alerts, or
  recommends for a specific person, for a medical purpose, is a device function.
- An LLM that writes person-specific health advice is a device function even
  when every answer is different and even when the prompt says "not medical advice".
- A feature that interprets lab, test, or self-test results falls under the IVD
  rules (IVDR in the EU), not the general device rules.
- When the user is a lay person, mark it. Lay use raises the usability and
  labelling bar, it does not lower the qualification.
- When unsure, say **borderline** and state which fact would decide it.

### 4. Check the wording

Search the project's user-facing text for claims that create a medical purpose.
Typical trigger words: diagnose, detect, screen, predict, risk of, monitor
(a condition), treat, therapy, dose, dosage, manage (a disease), prevent,
symptom checker, triage, clinically proven, doctor-approved, replaces your
doctor, "tells you if". Quote each hit with file and line, and propose a
neutral rewording only where the feature itself is non-device. Rewording does
not rescue a feature that still behaves as a device.

### 5. Write the records

Write two files into the user's repository (create `regulatory/` if needed),
using the templates in `assets/`:

- `regulatory/intended-purpose.md` from
  [assets/intended-purpose-template.md](assets/intended-purpose-template.md)
- `regulatory/device-determination.md` from
  [assets/device-determination-template.md](assets/device-determination-template.md)

Fill them from what you found. Leave the signature block for the human. Do not
sign, date, or approve on the user's behalf. Show the user both files and point
out every assumption you made.

### 6. Name the path

Recommend one path, then list the others briefly. In order of effort:

1. **Keep the shared version non-device.** Remove or hold back the device
   features, keep the wording neutral, keep the two records current. This is the
   right answer for most builders.
2. **Keep device features personal.** Use them yourself; do not hand them to others.
3. **Partner with a health institution.** In the EU and Switzerland a hospital
   or clinic can make and use device software in-house under MDR Art. 5(5)
   (Swiss MedDO Art. 9 and 18), for its own patients, with its own QMS and
   documentation. The builder supplies software; the institution is the
   manufacturer. Not available to individuals, start-ups, or patient groups.
4. **Join an existing manufacturer** that already holds certification and can
   take the feature into its product.
5. **Certify it yourself.** Under MDR Rule 11 most software that informs
   diagnosis or treatment decisions is class IIa or higher and needs a notified
   body; some software is class I and self-declared, but still needs a QMS,
   technical documentation, post-market surveillance, and registration. Budget
   months and real money.

For paths 3 to 5, point to the DearAuditor QMS baseline adoption profiles:
<https://github.com/AliakseiT/dearauditor-qms-baseline/blob/main/docs/adoption/profiles.md>
("In-house clinical software", "AI-based diagnostic"). For path 1 with AI
features, the "Digital health app" and "App with AI" profiles list what a
non-device product should still keep (privacy, security, AI management).

### 7. Re-check triggers

Tell the user to run this check again when they add a feature that interprets
data, add an integration with a device or lab, change who receives the tool,
enter a new country, or change the store or website text.

## Output format

1. One line: screening aid, not regulatory advice.
2. Overall answer in one sentence: likely not a device / likely a device /
   borderline, and the single fact that decides it.
3. The feature table.
4. Wording hits with file:line.
5. Recommended path and the alternatives.
6. Paths of the two records written, plus their open assumptions.
7. Open questions that only a regulatory professional or the authority can settle.

Keep it plain. No legal Latin, no scare language, no promises that a product
"is compliant".

## Limits to state honestly

- Whether sharing a free tool among private individuals, with no organisation
  behind it, is a "commercial activity" under EU product law is not settled for
  every case. Say so; do not guess either way.
- Publishing source code is not the same as offering a running service. The MDR
  has no open-source exemption, and there is no definitive guidance on code-only
  publication. Flag it as open.
- Other laws apply whether or not it is a device: data protection (GDPR, Swiss
  nFADP, HIPAA where relevant), the EU AI Act, consumer law. Mention them; do
  not analyse them unless asked.
- US rules (FDA software functions, clinical decision support, general wellness)
  differ from the EU. If the user targets the US, say the EU answer does not
  carry over and list the US tests from the reference file.
