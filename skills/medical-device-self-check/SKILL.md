---
name: medical-device-self-check
description: Check whether a health-related app, agent, or AI tool is likely a medical device before it is shared, and record the answer. Use when the project touches symptoms, diagnoses, medications or doses, lab or vital-sign values, mental health, fertility or cycles, risk scores, triage, or care decisions; when the user plans to share, publish, host, or sell a health tool; or when the user asks "is this a medical device", "do I need CE marking", "is this SaMD", or "can I share this app".
---

# Medical device self-check

This skill helps a builder find out, before sharing, whether their software is
likely a medical device. It reads the project, sorts each feature, flags
wording and behaviour that change the answer, drafts two short records, and
names the realistic paths forward.

It is a screening aid, not regulatory advice and not a classification decision.
Say so once, near the start of your answer, then get on with the work.

## The control question

Ask it for the product as a whole and again for every feature:

> **Once you share it, does it tell anyone something about a specific person's
> health that they are meant to act on?**

Then ask the second check, because some device software tells nobody anything:

> **Does it treat, deliver therapy to, or control a device acting on a specific
> person?**

The parts map to the legal tests (details in
[references/legal-tests.md](references/legal-tests.md)):

| Part | Legal test |
|---|---|
| "once you share it" | Placing on the market, putting into service, or offering a diagnostic or therapeutic service online (MDR Art. 2(27)-(29), Art. 5(1), Art. 6). Supply in the course of a commercial activity counts even when free of charge, and even when the provider sits outside the EU. Online diagnostic or therapeutic services under Art. 6(2) need the same commercial-activity context, paid or free. "Commercial activity" means a business-related context, judged case by case; the Blue Guide says occasional supplies by charities or hobbyists in principle are not one. Using a tool on your own health is not supply. Using it on your patients or clients is. |
| "a specific person's health" | An individual patient. The patient may be someone other than the user: a child, a parent, a client, a patient of a clinician. General information about a condition is not about a specific person. |
| "meant to act on" | A medical purpose: diagnosis, prevention, monitoring, prediction, prognosis, treatment, or alleviation of disease; diagnosis, monitoring, treatment, alleviation of, or compensation for an injury or disability; investigation or modification of a physiological or pathological process or state; control or support of conception. Cycles, fertility, pregnancy, and menopause count when the software interprets them for a person. |
| second check | Software that delivers therapy (a CBT programme, exposure therapy) or drives or influences a hardware medical device (a pump, CPAP, stimulator) is device software even with no advice on screen (MDR Annex VIII implementing rule 3.3; MDCG 2019-11 section 3.3). |

Keep two answers apart, and give them for each target country:

- **Feature answer.** No device features, device features, or borderline.
- **Market answer.** Needed only when there are device or borderline
  features. One of:
  - *placed on the market*: supply or an online service in a business-related
    context, paid or free;
  - *put into service*: a clinic, practice, or practitioner using the tool on
    its own patients or clients;
  - *in-house at a health institution* (MDR Art. 5(5), see path 3): only for
    tools the institution's own staff use within it, not apps that patients use
    at home (MDCG 2023-1 section 3.2.3);
  - *personal use only*, strictly for the builder's own health;
  - *unsettled*: the facts are known, but they point both ways on whether the
    supply is a commercial activity. When a company or organisation sells it,
    or runs ads or paid tiers in it, use *placed on the market* instead. This covers free sharing by a private
    person, free open-source projects run by volunteers, a foundation, a
    non-profit, or a company, and publication of source code only. Name the
    facts that point each way: regularity of supply, the product's
    characteristics and risk, the supplier's intentions, and any company,
    association, ads, donations, sponsorship, paid sibling product, release
    builds, container images, or app-store listing. Say which way they lean.
  - *unknown*: facts from step 2 are missing. List which ones.

  If it is placed on the market, the manufacturer is whoever markets it under
  their own name or trademark (MDR Art. 2(30)). For open-source projects, keep
  three roles apart:
  - the project that publishes releases, builds, or app-store listings under its
    name;
  - a person who runs their own copy for themselves or their family; nothing
    in the MDR clearly makes that supply, so say it is open;
  - someone who publishes a fork or a hosted service under their own name, or
    changes the intended purpose. Under MDR Art. 16(1) they take on the
    manufacturer's obligations.

"Device feature, market status unsettled" is a legitimate answer. Do not
collapse it into yes or no.

## Workflow

### 1. Read before asking

Read what the project says about itself and what it does. If there is no code
yet and the user only describes an idea, work from the description, say so in
the output, and skip the file:line evidence. Otherwise look at:

- `README*`, landing-page or store text, `docs/`, release notes;
- UI strings, onboarding screens, notifications, email templates;
- LLM system prompts, tool descriptions, and output templates;
- scoring, threshold, and rules code, and the tests for it;
- data models and integrations (wearables, CGMs, lab imports, EHR/FHIR, meters,
  pumps).

The intended purpose is what the maker says the software is for, on the label,
in the instructions, and in promotional material and statements (MDR Art.
2(12)). Read all of these, including UI text and README roadmap items: a
planned feature listed in the README is a statement of intent. A "not medical
advice" line does not cancel what the same product says and does elsewhere.
When the description and the behaviour disagree, say so in the record and
judge by what the product presents to its users. When the product never states
a purpose, judge by what its outputs invite the user to do.

### 2. Ask only what the code cannot tell you

Ask at most these, in one message, and skip any the repository already answers.
If you cannot ask, or the user does not know, write "not known", carry on, and
leave the matching fields in the records as "not known":

1. Who will use it, and about whom (self, family member, patients, clients)?
2. Who gets it: only you, a closed group, the public, a clinic? Through a link,
   an app store, a hosted website, or source code only?
3. Which countries: EU member states, Switzerland, UK, US, elsewhere?
4. Free or paid? Is there a company, association, clinic, ads, or donations
   behind it?
5. Do you intend to keep any feature that interprets health data or suggests
   actions?

### 3. Sort every feature

Build a table with one row per feature or agent tool:

| Feature | Output | About a specific person? | Medical purpose? | EU verdict | Likely EU class | Other markets | Why, and the fact that would change it |
|---|---|---|---|---|---|---|---|

Fill "Likely EU class" for device and borderline features, from Rule 11 (or
Rule 15, or the IVDR rules), and write "open" when the consequence of a wrong
output is unclear. For a borderline feature, give the class it would have if it
is a device. When a function may fall under the IVDR, give both the MDR and the
IVDR class. Step 6 depends on it.

Verdicts: **not a device**, **device**, **borderline**. Start from the patterns
in [references/feature-patterns.md](references/feature-patterns.md). Rules of
thumb:

- Storing, displaying, sending, and simple search of health data are not device
  functions on their own.
- Output that interprets, calculates, scores, ranks, predicts, alerts, or
  recommends for a specific person, for a medical purpose, is a device function.
- A chatbot that answers a person's own symptoms, medicines, or results is a
  device function even if it stores nothing. The user's message is the
  person-specific input. A "not medical advice" line in the prompt or the UI
  changes nothing.
- A schedule, threshold, or default that the builder ships is the builder's
  advice, even when the user can switch it off. Reminders at times the user or
  their clinician entered are not.
- An alert when the person's own readings cross a threshold the user or their
  clinician set is borderline. The software still watches a physiological
  signal for a person, but the limit is not the builder's. If the builder ships
  default thresholds, predicts, or alerts others, it is a device function.
- Re-displaying a result that another device already computed (a watch's own
  rhythm alert, a meter's own flag), unchanged, is display, not the app's own
  device function, even when a carer sees it. It becomes the app's own function
  when the app applies its own thresholds, adds analysis, trends, or advice, or
  decides who gets alerted.
- MDR or IVDR is decided per function, and only one applies to each. Software
  that derives information from specimen examination (lab values, test strips,
  blood glucose meter readings) points to the IVDR, which also covers
  monitoring therapeutic measures. MDCG 2019-11 lists insulin dose
  recommendation software as MDR device software. CGM sensors are MDR devices.
  When a feature sits on the line, name both candidates and say that MDCG
  2019-11 section 3 decides. Do not pick one with false confidence.
- When the user is a lay person, mark it. Lay use raises the usability and
  labelling bar. It does not lower the qualification.
- Cycle and fertility apps: a status such as "infertile", "low chance", or
  "safe" invites the user to have unprotected sex, so treat it as contraception
  (Rule 15, class IIb) unless the product clearly limits itself to trying to
  conceive and shows no such status. Saying "fertility awareness" instead of
  "contraception" does not change this.
- When unsure, say **borderline** and state which fact would decide it.

The EU examples do not carry over to the US or UK automatically. Fill "Other
markets" only for markets the user named, and say "not assessed" otherwise.

### 4. Check the wording, then check it again against behaviour

Search user-facing text for claims that create a medical purpose. Trigger
words: diagnose, detect, screen, predict, risk of, monitor (a condition), treat,
therapy, dose, dosage, manage (a disease), prevent, symptom checker, triage,
clinically proven, doctor-approved, replaces your doctor, "tells you if", ask a
doctor, second opinion, fertile, infertile, ovulation, safe days,
contraception. Check roadmap and "coming soon" lists too.

Also flag framing that tries to escape the rules: "for education only",
"research prototype", "wellness", "coach", "readiness", "insights", "not a
diagnosis". None of them changes the answer if the output is still
person-specific medical advice.

Quote each hit with file and line. Propose neutral rewording only where the
feature itself is non-device. Rewording does not rescue a feature that still
behaves as a device. For a feature that exists only on a roadmap, removing it
is enough; rewording counts only if the planned feature itself changes to a
non-device one. If you rewrite strings yourself, do not use the rewritten
text as evidence on a re-run. Re-check the behaviour.

### 5. Draft the records

Check whether `regulatory/intended-purpose.md` or
`regulatory/device-determination.md` already exists. If it does, read it as the
builder's earlier assessment, compare it with what the code does now, and never
overwrite it without asking. If you cannot ask, show the drafts in your answer
and write no files.

If the user only asked a question, show the two drafts in your answer and ask
before adding files. If they agree, or asked for records, write:

- `regulatory/intended-purpose.md` from
  [assets/intended-purpose-template.md](assets/intended-purpose-template.md)
- `regulatory/device-determination.md` from
  [assets/device-determination-template.md](assets/device-determination-template.md)

Fill them from what you found. Every line of the intended purpose must be true
of the software's behaviour. If the behaviour contradicts a line, the fix is to
change the behaviour or drop the line, not to soften the wording. Do not sign,
date, or approve on the user's behalf. Point out every assumption you made.

### 6. Name the path

Recommend one path, then list the others briefly. In order of effort:

1. **Keep the shared version non-device.** Remove or hold back the device
   features and keep the wording neutral. Recommend this only if the product
   stays useful without them. If there are no device features, the advice is
   to keep it that way and re-check on the triggers in step 10. If there are
   only borderline features, keep each one on the non-device side of the fact
   that decides it in the table, and say what that means in practice.
2. **Keep device features for personal use.** Use them for your own health only.
   Not on patients, clients, or other people.
3. **Build it inside a health institution.** Only for tools that the
   institution's own staff use in the care of its patients, on site or
   remotely. A hospital or clinic can manufacture and use such device software
   without CE marking under MDR Art. 5(5) (IVDR Art. 5(5) for IVD software).
   Conditions (a) to (h) apply: among them no transfer to another legal entity,
   an appropriate QMS, a documented justification that no equivalent device on
   the market meets the patient group's needs, Annex I compliance, a public
   declaration, and review of clinical experience. For IVD software the
   institution's laboratory must also comply with EN ISO 15189 or national
   equivalents (IVDR Art. 5(5)(c)). The exemption does not cover
   manufacture on an industrial scale, and Member States may restrict it.
   MDCG 2023-1 adds limits that matter for builders:
   - Apps that patients use outside the institution, for example to enter or
     view their own data, are not in-house devices (section 3.2.3). Most
     consumer and patient apps therefore cannot use this path.
   - Manufacture can start from parts, components, or another product, and
     research-use-only products can be components (sections 3.2.1 and 3.2.2).
     The institution is the manufacturer and must carry out and document that
     work.
   - Use across sites is possible only within one legal entity (section 3.4).

   Switzerland has the same route under MedDO Art. 9, with notification to
   Swissmedic under Art. 18. A health institution is "an organisation the
   primary purpose of which is the care or treatment of patients or the
   promotion of public health" (MDR Art. 2(36)). Builders, start-ups, and
   patient groups cannot use this path for their own products. Whether a
   one-person practice qualifies is for the national authority to say. The
   baseline's "In-house clinical software" profile and its in-house
   justification record template are where an institution records its own
   basis; the baseline does not assert the exemption for it.
4. **Use or join an existing manufacturer.** Use a CE-marked product that
   already does the job, or bring the feature to a manufacturer that holds
   certification and can take it into its product.
5. **Certify it yourself.** MDR Rule 11 has two branches:
   - Software that provides information used to take diagnostic or therapeutic
     decisions is class IIa; class IIb if a decision could cause a serious
     deterioration of health or surgery; class III if it could cause death or
     an irreversible deterioration.
   - Software that monitors physiological processes is class IIa; class IIb
     when it monitors vital parameters whose changes could mean immediate
     danger.

   An alarm on a reading is usually monitoring (IIa or IIb). When an output
   also tells the person which treatment decision to take, the decision branch
   applies too, and the stricter class wins. MDCG 2019-11 places insulin dose
   advice at IIb although a wrong dose can kill, so give the range rather than
   one class; the manufacturer classifies and the notified body checks it.
   Class IIa and higher need a notified body. Software for
   contraception is class IIb under Rule 15.
   Class I covers only the remaining software, such as the conception-support
   app in MDCG 2019-11. Class I needs no notified body, but still needs a QMS
   (Art. 10(9)), technical documentation, clinical evaluation, post-market
   surveillance, a person responsible for regulatory compliance, and
   registration. Under the IVDR, every class except non-sterile class A needs a
   notified body. Budget months and real money.

For paths 3 to 5, point to the DearAuditor QMS baseline adoption profiles:
<https://github.com/AliakseiT/dearauditor-qms-baseline/blob/main/docs/adoption/profiles.md>
("In-house clinical software", "AI-based diagnostic"). For path 1 with AI
features, the "Digital health app" and "App with AI" profiles list what a
non-device product should still keep: privacy, security, and AI management.

### 7. Safety features

Some device features protect people, and removing them blindly makes things
worse. Suicide-risk detection, alarms on vital signs, and dosing for conditions
where a wrong dose is dangerous can reach class IIb or III. A small team cannot
certify them alone.

Never tell the user to remove a crisis resource because the detector around it
is a device feature. The non-device version keeps the safety net and drops the
judgement: crisis lines and emergency information always visible to everyone,
with no "you seem to be at risk" message.

When people already rely on a device feature for their safety, such as a
low-glucose alarm used at night, switching it off overnight can hurt them, and
leaving it as it is does not resolve the legal question. Say both. Recommend
that current users first set up an alarm from a certified product (often the
sensor maker's own app does this), then change the shared build, and get
regulatory advice for the order and timing. Do not recommend one alone.

### 8. If it is already shared

Do not tell the user to delete anything. Suggest, in this order:

1. Turn the device features off in the shared build, or stop sharing that
   build, until the user picks a path. For safety features people rely on,
   follow the order in step 7 instead. For a tool used inside a clinic or
   practice, stop using the device feature on patients until then. Keep safety
   resources on.
2. Tell current users what changed and why, and that they should follow their
   clinician's instructions rather than the old feature.
3. Keep the old version, its prompts, and its outputs. They are the record of
   what was shared.
4. If an output may have harmed anyone, advise getting regulatory advice now
   and contacting the national authority (for example Swissmedic, BfArM).

### 9. When the user wants to keep a device feature

Say so when no non-device version keeps the feature's value. An AI coach that
adjusts a child's insulin dose has no non-device form, because the dose advice
is the point. Offer what does exist:

- a non-device version that helps the user prepare for and follow their care
  team's plan (logs, charts, questions for the next visit), with the decisions
  left to the care team;
- the device version built by a manufacturer (paths 4 and 5 in step 6), or,
  for a tool that clinicians use inside their institution, by that institution
  (path 3), with the clinical evidence, quality system, and post-market
  monitoring the target market requires.

### 10. Re-check triggers

Tell the user to run this check again when they add a feature that interprets
data, add an integration with a device, lab, or pump, change who receives the
tool or how, enter a new country, or change the store, website, or README text.

## Output format

1. One line: screening aid, not regulatory advice.
2. For each target country, the feature answer and the market answer, each with
   the single fact that decides it or what is still unknown.
3. The feature table.
4. Wording and behaviour hits with file:line.
5. Recommended path and the alternatives.
6. The two record drafts, or the paths of the files written, with their open
   assumptions.
7. What you could not inspect or verify (missing code, external services,
   private prompts).
8. Open questions that only a regulatory professional or the authority can
   settle.

Keep it plain. No legal Latin, no scare language, no promises that a product
"is compliant".

## Limits to state

- "Commercial activity" is judged case by case. The Blue Guide (2022, section
  2.2) defines it as "providing goods in a business related context", says
  non-profit organisations can be in one, and says "occasional supplies by
  charities or hobbyists should not be considered as taking place in a business
  related context". It names the regularity of supplies, the characteristics of
  the product, and the intentions of the supplier as factors. A permanently
  hosted service used by many people is not obviously occasional. Say which
  factors apply; do not decide the case.
- Publishing source code differs from supplying a running tool. The MDR has no
  open-source exemption and there is no definitive guidance on code-only
  publication. A hosted demo, an app-store listing, a downloadable build, or a
  container image for non-developers moves it toward supply. Name which of
  these the project has.
- Other laws apply whether or not it is a device: data protection (GDPR, Swiss
  nFADP, HIPAA where relevant), the EU AI Act, consumer law, and for medicines,
  prescribing and pharmacy rules. Mention them; do not analyse them unless asked.
- US rules (FDA software functions, clinical decision support, general
  wellness) and UK rules (UK MDR 2002, MHRA, UKCA marking) differ from the EU.
  The feature analysis usually carries over. The legal answer and the route to
  market do not. List the US tests from the reference file when the US is a
  target.
