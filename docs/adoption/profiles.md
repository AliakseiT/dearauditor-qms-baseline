# Adoption Profiles — Detail

Detailed view of each optional adoption profile. Start with the
[adoption profiles overview](README.md) for how profiles work, the core
baseline, and how to apply one. The source of truth for every list below is
[`matrices/adoption_profiles.yml`](../../matrices/adoption_profiles.yml).

> Profiles are **optional adoption aids, not requirements**, and are **not
> regulatory advice**. Each profile adds layers on top of the shared
> [core baseline](README.md#the-core-baseline-every-profile); it never removes a
> core control. Your completed records belong in your adopter repository, not in
> this public upstream baseline.

---

## AI-based diagnostic

The most complete profile — the full baseline plus the AI management layer. Every
control this profile needs is already in the baseline.

- **For:** software intended for a medical purpose (diagnosis, screening,
  triage, decision support) that embeds AI/ML components and qualifies as a
  medical device (SaMD).
- **Not for:** non-device wellness or general digital-health apps; software with
  AI features but no medical purpose.

**Adds on top of core**

- **SOPs:** SOP-007 (medical device file), SOP-008 (design & development),
  SOP-013 (regulatory incident reporting), SOP-014 (post-market surveillance),
  SOP-015 (nonconforming product), SOP-018 (risk management), SOP-019
  (usability engineering), SOP-021 (information security), SOP-022 (AI
  management system), SOP-023 (data protection & privacy), SOP-025 (clinical
  evaluation and PMCF).
- **Gap analyses:** ISO 13485, ISO 14971, IEC 62304, IEC 62366-1, IEC 82304-1,
  MDR clinical evaluation (Art. 61, Annex XIV), ISO/IEC 42001, ISO/IEC 27001,
  GDPR, Swiss nFADP, the privacy gap index, and `regulatory_market_scope.yml`.
- **Record families:** `records/mdf`, `records/clinical`, `records/design`, `records/risk`,
  `records/usability`, `records/incidents`, `records/pms`,
  `records/nonconformity`, `records/aims`, `records/isms`, `records/privacy`.

**`qms_intent` standards:** ISO 13485:2016 (+A11:2021); ISO 14971:2019
(+A11:2021); IEC 62304:2006 (+A1:2015); IEC 62366-1:2015 (+A1:2020);
IEC 82304-1:2016; ISO/IEC 42001:2023; ISO/IEC 27001:2022 (incl. Amd 1:2024);
EN 18286:2026 (EU AI Act provider QMS) when the AI system is provided in the EU;
GDPR / Swiss nFADP where in scope — on top of the core ISO 9001:2015.

**Boundary.** Device qualification and classification must be determined per
[`regulatory_market_scope.yml`](../../matrices/regulatory_market_scope.yml)
before development and release. The AI layer (SOP-022, ISO/IEC 42001) applies to
AI components inside the device and to AI-bearing supplier interfaces. Device
software that needs notified-body assessment is high-risk under Regulation (EU)
2024/1689; for EU market placement, combine this profile with
**EU AI Act high-risk provider** for SOP-024 and EN 18286.

**Adopter must provide.** Product intended use, indications, claims, and
regulatory classification; the conformity route and notified-body / regulator
interactions for the target markets.

---

## App with AI

Every control this profile needs is already in the baseline.

- **For:** a general software product that embeds AI/ML features but has no
  medical purpose and does not qualify as a medical device. The distinguishing
  layer is AI management plus security and privacy.
- **Not for:** software intended for a medical purpose; products making any
  diagnostic, therapeutic, or clinical claim.

**Adds on top of core**

- **SOPs:** SOP-021 (information security), SOP-022 (AI management system),
  SOP-023 (data protection & privacy), SOP-019 (usability — optional good
  practice).
- **Gap analyses:** ISO/IEC 42001, ISO/IEC 27001, GDPR, Swiss nFADP, the privacy
  gap index.
- **Record families:** `records/aims`, `records/isms`, `records/privacy`,
  `records/usability` (optional).

**`qms_intent` standards:** ISO 9001:2015 (incl. Amd 1:2024); ISO/IEC 42001:2023;
ISO/IEC 27001:2022 (incl. Amd 1:2024); EN 18286:2026 when an EU market placement
is made under Regulation (EU) 2024/1689; GDPR / Swiss nFADP where personal data
is processed.

**Boundary.** Explicitly **not** a medical device: the ISO 13485 / IEC 62304 /
IEC 62366-1 medical-device controls and the medical device file are out of scope
unless the product later acquires a medical purpose.

**Escalation.** → **AI-based diagnostic** when AI output is used for a medical
purpose or the product makes a diagnostic/therapeutic claim (it then qualifies
as SaMD). → **EU AI Act high-risk provider** when the AI system is high-risk
under Regulation (EU) 2024/1689 (for example an Annex III use case) and is
placed on the EU market or put into service in the EU.

**Adopter must provide.** Confirmation that the product makes no medical claim
and is out of device scope.

---

## Digital health app

Every control this profile needs is already in the baseline.

- **For:** a consumer or professional digital-health / wellness application that
  processes health-adjacent personal data but does **not** make a medical claim
  and does not qualify as a medical device. Privacy and security are the
  load-bearing layers, with product-safety good practice for health software.
- **Not for:** software intended for a medical purpose or making a medical claim.

**Adds on top of core**

- **SOPs:** SOP-021 (information security), SOP-023 (data protection & privacy),
  SOP-019 (usability — optional good practice).
- **Gap analyses:** ISO/IEC 27001, IEC 82304-1, GDPR, Swiss nFADP, the privacy
  gap index.
- **Record families:** `records/isms`, `records/privacy`, `records/usability`
  (optional).

**`qms_intent` standards:** ISO 9001:2015 (incl. Amd 1:2024); ISO/IEC 27001:2022
(incl. Amd 1:2024); IEC 82304-1:2016 (health-software product safety, good
practice); GDPR / Swiss nFADP.

**Boundary.** Maintain an explicit non-device / wellness boundary. The product
must not make a diagnostic, therapeutic, or other medical claim without
re-qualifying it. IEC 82304-1 is applied as health-software product-safety good
practice, not as evidence of device conformity.

**Escalation.** → **AI-based diagnostic** if the product makes a medical claim
or is intended for a medical purpose. → **App with AI** (additionally) if the
product embeds AI/ML features — adopt the AI management layer (SOP-022,
ISO/IEC 42001) as well.

**Adopter must provide.** A documented non-device determination and the basis
for the wellness boundary.

---

## In-house clinical software

The baseline provides the general medical-software controls; the in-house
regulatory basis is **not** in the baseline and is adopter-supplied (see
*Adopter must provide* below).

- **For:** software developed and used inside a single health institution (e.g.
  a clinic or hospital) for its own patients rather than placed on the market.
  The baseline supplies the general medical-software lifecycle, risk, usability,
  security, and privacy controls such software still needs.
- **Not for:** software placed on the market or supplied to other organisations
  (use **AI-based diagnostic**).

**Adds on top of core**

- **SOPs:** SOP-008 (design & development, scaled), SOP-012 (feedback &
  complaints — internal user feedback), SOP-014 (post-market surveillance —
  scaled internal monitoring), SOP-018 (risk management), SOP-019 (usability),
  SOP-021 (information security), SOP-023 (data protection & privacy).
- **Gap analyses:** ISO 14971, IEC 62304, IEC 62366-1, ISO/IEC 27001, GDPR,
  Swiss nFADP, the privacy gap index, and `regulatory_market_scope.yml`.
- **Record families:** `records/design`, `records/risk`, `records/usability`,
  `records/isms`, `records/privacy`, `records/feedback`, `records/pms`,
  `records/mdf` (for the in-house justification record).
- **Added record template:**
  [`records/mdf/in_house_health_institution_justification_template.md`](../../records/mdf/in_house_health_institution_justification_template.md)
  — an adopter-completed record of the in-house determination.

**`qms_intent` standards:** ISO 9001:2015 (incl. Amd 1:2024); ISO 14971:2019
(+A11:2021); IEC 62304:2006 (+A1:2015), tailored to the in-house context;
IEC 62366-1:2015 (+A1:2020); ISO/IEC 27001:2022 (incl. Amd 1:2024); GDPR /
Swiss nFADP.

**Boundary.** ISO 13485 certification is optional here and is applied (if at
all) as good practice rather than as a market-access requirement. The
device-vs-non-device qualification question is still resolved per
[`regulatory_market_scope.yml`](../../matrices/regulatory_market_scope.yml).

**Escalation.** → **AI-based diagnostic** when the software is placed on the
market, supplied to other organisations, or otherwise leaves the in-house /
own-use boundary.

**Adopter must provide.**

- The regulatory basis for the in-house / own-use pathway **in the adopter's own
  jurisdiction** (for example, the applicable health-institution or own-device
  provisions). **The baseline does not pre-assert any specific exemption
  clause;** the adopter records its determination in the in-house justification
  record above.
- The determination that no suitable equivalent device is available, where the
  chosen pathway requires it.
- The internal-use boundary and the conditions under which the software may be
  used.

---

## Clinical-trial / study-support software

This profile is **opt-in**: per [issue #373](https://github.com/AliakseiT/dearauditor-qms-baseline/issues/373)
it is not part of the default baseline and is selected explicitly. The baseline
supplies only QMS-tooling validation, lifecycle, security, and privacy controls;
**the clinical-research control layer is not part of the baseline and must be
supplied by the adopter.**

- **For:** software used as a computerized system in clinical research (for
  example data capture, study management, ePRO).
- **Not for:** default adoption.

**Adds on top of core**

- **SOPs:** SOP-021 (information security), SOP-023 (data protection & privacy).
- **Work instructions:**
  [`WI-001`](../../wis/WI-001-VerificationAndValidationExecution.md) (V&V
  execution),
  [`WI-002`](../../wis/WI-002-ConfigurationAndReleaseManagementExecution.md)
  (configuration & release execution) — alongside the core SOP-006 (software
  validation) and SOP-020 (software lifecycle & release).
- **Gap analyses:** the optional
  [GAMP 5 / GxP / CSV overlay](../../matrices/gamp5_gxp_gap_analysis.yml) (maps
  which GxP/CSV/Part 11/Annex 11 expectations the baseline already covers by reuse
  versus what you must supply), plus ISO/IEC 27001, GDPR, Swiss nFADP, and the
  privacy gap index.
- **Record families:** `records/validation`, `records/verification_validation`,
  `records/configuration`, `records/isms`, `records/privacy`.

**`qms_intent` standards:** ISO 9001:2015 (incl. Amd 1:2024); ISO/IEC 27001:2022
(incl. Amd 1:2024); GDPR / Swiss nFADP.

**Boundary.** This profile reuses the baseline's computerized-system validation
(SOP-006), lifecycle/release (SOP-020), and the V&V and configuration work
instructions. It does **not** provide clinical-research-specific controls.

**Adopter must provide** (this is the substance of the profile, not the
baseline):

- Good Clinical Practice (GCP) processes appropriate to the adopter's role
  (sponsor, CRO, site) — not covered by the baseline.
- Computerized-system validation depth and data-integrity (ALCOA+) controls for
  the regulated-research context — beyond the baseline's QMS-tooling validation.
- Electronic records / electronic signatures mapping to the applicable framework
  (for example 21 CFR Part 11, EU Annex 11) — not asserted by the baseline.
- Sponsor / CRO / site interface obligations and trial-master-file linkage.

---

## EU AI Act high-risk provider

Most controls are in the baseline. You supply the high-risk determination, the
conformity-assessment route, and the Annex IV technical documentation.

- **For:** a provider of an AI system that is high-risk under Regulation (EU)
  2024/1689 and is placed on the EU market or put into service in the EU. That
  covers Art. 6(1) with Annex I (the AI system is a safety component of, or is
  itself, a product that needs third-party conformity assessment) and Art. 6(2)
  with Annex III (a listed high-risk use case). It combines with another profile,
  for example **AI-based diagnostic** for device software.
- **Not for:** AI products with no EU market placement (see **App with AI**); a
  substitute for your own high-risk determination under Art. 6.

**Adds on top of core**

- **SOPs:** SOP-022 (AI management system), SOP-024 (AI Act provider QMS,
  EN 18286:2026), SOP-021 (information security), SOP-023 (data protection &
  privacy).
- **Gap analyses:** EN 18286, ISO/IEC 42001, ISO/IEC 27001, GDPR, Swiss nFADP,
  the privacy gap index.
- **Record families:** `records/aims`, `records/ai_act`, `records/isms`,
  `records/privacy`.

**`qms_intent` standards:** ISO 9001:2015 (incl. Amd 1:2024); ISO/IEC 42001:2023;
EN 18286:2026 (Reg. (EU) 2024/1689 Art. 17); ISO/IEC 27001:2022 (incl. Amd
1:2024); GDPR / Swiss nFADP where personal data is processed.

**Boundary.** Record the high-risk qualification and the conformity-assessment
route (Annex VI internal control or Annex VII notified body) in
[`regulatory_market_scope.yml`](../../matrices/regulatory_market_scope.yml)
before market placement. ISO 13485 device controls apply only when the product
is also a medical device; combine with **AI-based diagnostic** in that case.

**Activation.** Adopt this profile when the EN 18286 commitment moves to
`applied`, which has to happen before market placement. See
[EN 18286 staging](en-18286-staging.md) for what to do while the commitment is
`planned` or `unknown`.

**Adopter must provide.**

- Role determination: provider versus deployer, importer, or distributor.
- The conformity-assessment route decision.
- Annex IV technical documentation, in addition to any device technical
  documentation.
- Post-market monitoring and serious-incident procedures that meet the Art. 73
  deadlines.

---

## Community and non-profit manufacturer

The baseline provides the medical-device controls. The governance layer for a
volunteer organisation is adopter-supplied (see *Adopter must provide* below).

- **For:** a non-profit organisation (association, foundation, charity) that is
  the legal manufacturer of device software whose code comes from an open
  community project.
- **Not for:** community projects that keep their shared version non-device
  (use **Digital health app**); health institutions using their own software
  in-house (use **In-house clinical software**); companies, which need the same
  device controls without this governance layer (and **AI-based diagnostic**
  only if the device embeds AI).

**How it works**

1. The non-profit keeps its own controlled repository for the certified build.
2. It brings the initial community code under IEC 62304, either as legacy
   software (clause 4.4) or by retrospective verification, and lists
   third-party libraries as SOUP (SOP-020, the
   [SOUP list template](../../records/design/external_dependency_and_soup_list_template.md)).
3. Later community changes enter only as design changes that trained staff
   review, verify, and accept (SOP-008, SOP-009, SOP-011). Contributors are not
   suppliers and stay outside the QMS; a DCO or CLA traces each change to a
   person.
4. The non-profit builds, signs, and releases the certified build under its own
   name, with labelling and UDI that tell it apart from community builds.
5. Community builds stay outside the QMS only if they carry no medical claims
   and are not supplied as the device. Anyone who markets a build under their
   own name, changes its intended purpose, or modifies a certified build in a
   way that may affect compliance takes on manufacturer obligations (MDR
   Art. 16(1)(a) to (c)).

Product liability follows a similar split, but the regimes differ. Under the
MDR, supply in a commercial activity makes a manufacturer whether it is paid
or free. Directive (EU) 2024/2853 excludes free and open-source software
developed or supplied outside a commercial activity (Art. 2(2)), and makes a
manufacturer that integrates such software into a product it supplies
commercially liable for its defects (recital 15).

**Adds on top of core**

- **SOPs:** SOP-007 (medical device file), SOP-008 (design & development),
  SOP-012 (feedback & complaints), SOP-013 (regulatory incident
  reporting), SOP-014 (post-market surveillance), SOP-015 (nonconforming
  product), SOP-018 (risk management), SOP-019 (usability engineering), SOP-021
  (information security), SOP-023 (data protection & privacy), SOP-025 (clinical
  evaluation and PMCF).
- **Core SOPs that carry most of the community load:** SOP-003 (internal audit
  independence), SOP-009 (change management), SOP-010 (supplier control, for
  real suppliers only), SOP-011 (competence of volunteers), SOP-016 (metrics
  such as role coverage and triage times), SOP-020 (release, SOUP, retirement).
- **Work instructions:** WI-001 (V&V execution), WI-002 (configuration &
  release execution).
- **Gap analyses:** ISO 13485, MDR clinical evaluation, ISO 14971, IEC 62304,
  IEC 62366-1, IEC 82304-1, ISO/IEC 27001, GDPR, Swiss nFADP, the privacy gap
  index, and `regulatory_market_scope.yml`.
- **Record families:** `records/mdf`, `records/clinical`, `records/design`,
  `records/risk`, `records/usability`, `records/feedback`, `records/incidents`,
  `records/pms`, `records/nonconformity`, `records/isms`, `records/privacy`.

**`qms_intent` standards:** ISO 13485:2016 (+A11:2021); ISO 14971:2019
(+A11:2021); IEC 62304:2006 (+A1:2015); IEC 62366-1:2015 (+A1:2020);
IEC 82304-1:2016; ISO/IEC 27001:2022 (incl. Amd 1:2024); 21 CFR Part 820
(QMSR) when the US is a target, without a baseline gap analysis; GDPR / Swiss
nFADP where in scope.

**Boundary.** Neither the EU MDR nor US law gives a non-profit manufacturer
lighter obligations because it is a non-profit, and the baseline asserts no
such relief. Size-based relief applies on the usual conditions: MDR Art. 15(2)
for micro and small enterprises, and FDA small-business fees. The current MDR
has no statutory notified-body fee reduction; some notified bodies offer SME
discounts, and the Commission's revision proposal would make them mandatory.
The baseline SOPs have no community-specific steps yet; the adopter adds them
to SOP-008 (change intake), SOP-012 (public trackers and the private channel),
and SOP-021 (release signing, SBOM, vulnerability disclosure). For the costs of adding the EU to an FDA-cleared product, see
the [cost model](community-nonprofit-cost-model.md), which is dated and kept out
of this profile because fees change every year.

**Escalation.** → **AI-based diagnostic** (additionally) when the device
software embeds AI/ML components. → **EU AI Act high-risk provider** when that
AI system is high-risk under Regulation (EU) 2024/1689 Art. 6(1) and is placed
on the EU market.

**Adopter must provide.**

- **Governance:** the legal entity that is the manufacturer; statutes or board
  resolutions naming top management and the management representative, with
  authority to stop a release or start a field safety corrective action
  regardless of community consensus; control of the name, trademark, signing
  keys, domains, repository administration, and app-store accounts, with
  escrow or deputies so no single person holds them; a site where unannounced
  audits can take place.
- **Intake rule for community code:** the controlled repository, the IEC 62304
  route for the initial version, the SOUP list, how later changes are reviewed
  and accepted, and a contribution policy. A DCO certifies provenance only; a
  CLA or an explicit licence grant may also be needed.
- **Release integrity:** builds on infrastructure the manufacturer controls,
  pinned dependencies and an SBOM, signed releases, distinct labelling and UDI,
  and coordinated vulnerability disclosure. Security patches are device
  changes; plan to assess them quickly instead of keeping a long freeze.
- **Complaints:** a private channel next to public issue trackers, redaction of
  health data, and triage that separates the certified build from community
  builds and forks.
- **People:** named, trained people in the regulatory-compliance and quality
  roles, with deputies and a duty rota that meets the reporting deadlines (MDR
  Art. 87; 21 CFR 803; GDPR Art. 33), and time committed in writing. Rotating
  volunteers cannot hold them.
- **Internal audit independence:** role separation, a cross-audit with a peer
  organisation, or a contracted auditor.
- **Conflicts of interest:** a policy and register for board members, quality
  and regulatory roles, auditors, and clinical evaluators.
- **Licences:** compliance for open-source components in the certified build,
  including copyleft obligations.
- **EU duties:** person responsible for regulatory compliance (Art. 15);
  authorised representative for a manufacturer outside the EU (Art. 11);
  EUDAMED actor and device registration (Art. 29, 31); UDI (Art. 27);
  languages (Art. 10(11)); importer and distributor roles, including app
  stores (Art. 13, 14); PMS plan and PSUR (Art. 84, 86); Swiss CH-REP where
  Switzerland is in scope.
- **US duties:** registration and listing (21 CFR 807); a US agent for a
  manufacturer outside the US; medical device reporting (21 CFR 803);
  corrections and removals (21 CFR 806); UDI (21 CFR 830); cybersecurity for
  cyber devices (FD&C Act section 524B); a decision on whether each change
  needs a new 510(k).
- **Funding:** fees, clinical investigations where needed, liability cover,
  post-market surveillance, vigilance, and an orderly retirement with record
  retention if funding or volunteers run out, reviewed in management review.
- **Product:** intended use, classification, and the conformity route for each
  target market.
