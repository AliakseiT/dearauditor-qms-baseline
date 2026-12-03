# Legal tests behind the control question

Primary texts paraphrased below. Quote the source, not this file, when the user
needs a citation. Check the current consolidated text before relying on a
detail; guidance documents are revised.

## EU: Regulation (EU) 2017/745 (MDR)

- **Art. 2(1), medical device.** Software intended by the manufacturer for one
  or more specific medical purposes for human beings: diagnosis, prevention,
  monitoring, prediction, prognosis, treatment or alleviation of disease;
  diagnosis, monitoring, treatment, alleviation of or compensation for an injury
  or disability; investigation, replacement or modification of the anatomy or of
  a physiological or pathological process or state; providing information from
  in vitro examination of specimens; control or support of conception.
- **Art. 2(2), accessory, and Annex VIII implementing rule 3.3.** Software that
  drives or influences the use of a device falls in the same class as the device.
  It can be regulated even when it shows no advice.
- **Art. 2(12), intended purpose.** The use the manufacturer intends, according
  to the label, instructions for use, promotional or sales materials or
  statements, and the clinical evaluation. A disclaimer does not override what
  the rest of the material and the software's behaviour say.
- **Art. 2(27)-(29), making available, placing on the market, putting into
  service.** Making available is any supply for distribution, consumption, or
  use on the Union market in the course of a commercial activity, **whether in
  return for payment or free of charge**. Placing on the market is the first
  making available. Putting into service is making a device available to the
  final user ready for first use for its intended purpose, for example deploying
  a tool in a practice. Art. 5(1) requires compliance before either.
- **Art. 2(30), manufacturer.** Whoever manufactures or fully refurbishes a
  device, or has it designed or manufactured, and markets it under their name or
  trademark.
- **Art. 6, distance sales.** A device offered through an online service to
  people in the Union must comply, also when the provider is outside the EU.
  Software that is not placed on the market but is used in a commercial
  activity, paid or free, to provide a diagnostic or therapeutic service to
  people in the Union online or by other means of communication must also
  comply (Art. 6(2)).
- **Art. 5(5), in-house devices.** Health institutions may manufacture and use
  devices in-house without CE marking under conditions (a) to (h): not
  transferred to another legal entity, appropriate QMS, a justification that
  the patient group's needs cannot be met by an equivalent CE-marked device,
  information to the authority on request, a public declaration, documentation,
  experience review and corrective action. Devices must also meet the general
  safety and performance requirements of Annex I, and the exemption does not
  cover manufacturing on an industrial scale. Only health institutions qualify,
  and the institution is the manufacturer. It may build on supplied software
  but must carry out and document the manufacturing itself. MDCG 2023-1
  explains the conditions.
- **Art. 15(2), person responsible for regulatory compliance.** Micro and small
  enterprises need not employ one but must have one permanently and continuously
  at their disposal.
- **Annex VIII, Rule 11.** Software that provides information used to take
  decisions for diagnosis or therapy is class IIa; IIb if a decision could cause
  serious deterioration of health or surgery; III if it could cause death or
  irreversible deterioration. Software that monitors physiological processes is
  IIa; IIb for vital parameters where variations could mean immediate danger.
  All other software is class I. Class IIa and above need a notified body.
  Class I still needs a QMS (Art. 10(9)), technical documentation, clinical
  evaluation, post-market surveillance, and registration.
- **Annex VIII, Rule 15.** Devices used for contraception are class IIb. An app
  that tells a user which days are "safe" for unprotected sex is contraception,
  not conception support.

## EU: Regulation (EU) 2017/746 (IVDR)

- **Art. 2(2), in vitro diagnostic device.** Includes software intended to
  provide information from the examination of specimens derived from the human
  body, for example about a physiological or pathological state, a
  predisposition, or to predict treatment response or define therapeutic measures.
- Only one regulation applies to each function (MDR Art. 1(6)(a)). Software
  that derives information from specimen examination, such as lab results, test
  strips, or blood glucose meter readings, points to the IVDR, which also covers
  defining or monitoring therapeutic measures. MDCG 2019-11 still lists insulin
  dose recommendation software among its MDR examples, and CGM sensors are MDR
  devices. MDCG 2019-11 section 3 gives the decision steps; name the candidates
  when a function sits on the line.
- Every IVD class except non-sterile class A needs a notified body. Under Annex
  VIII Rule 4(a), self-testing devices are class C, including blood glucose
  self-testing. The class B exceptions are pregnancy, fertility, and cholesterol
  tests, and glucose, erythrocytes, leucocytes, or bacteria **in urine**.
- **Art. 5(5)** has the same in-house route as the MDR, with an added condition
  that the institution's laboratory complies with EN ISO 15189 or applicable
  national provisions.

## EU guidance and case law

- **MDCG 2019-11 rev.1 (Qualification and classification of software).**
  - Simple search, storage, archival, communication, and lossless compression
    are not device functions on their own.
  - Software that processes, analyses, interprets, calculates, creates, or
    modifies medical information can be device software if that is governed by
    a medical intended purpose.
  - Wellness and fitness apps, invoicing, staff planning, messaging, and
    general-purpose software are not device software.
  - Device software may be meant for professionals or lay persons.
  - Examples of device software in the guidance: insulin dose recommendations to
    patients; a depression app that picks exercises based on the patient's input;
    a fertility-status app that supports conception (class I under Rule
    11(c)); EHR-integrated therapy
    recommendations and drug-interaction alerts.
  - Comparing a lab result with acceptance limits set by the user is not IVD
    software (Annex I, note f.1). The note is about laboratory information
    systems, where the lab sets the limits. Do not stretch it to consumer apps
    that set their own ranges or add meaning.
- **CJEU C-329/16 Snitem (7 December 2017).** Software that uses
  patient-specific data to detect, for example, contraindications, drug
  interactions, or excessive doses is a medical device even though it does not
  act on the body.

## Switzerland

- **MedDO (SR 812.213)** follows the MDR definitions and classification.
  Art. 9 adopts MDR Art. 5(5) for health institutions; Art. 18 requires
  notifying Swissmedic before first use.
- **IvDO (SR 812.219)** has parallel provisions for IVD software. Check its
  in-house and notification articles in the current text before citing them.
- Manufacturers outside Switzerland need a Swiss authorised representative
  (CH-REP) to place devices on the Swiss market.
- **nFADP (SR 235.1)** for personal data, regardless of device status.

## United States

- **FD&C Act §201(h)** defines a device; **§520(o)(1)** excludes some software
  functions: (A) administrative support, (B) maintaining or encouraging a healthy
  lifestyle unrelated to diagnosis or treatment of a disease, (C) electronic
  patient records, (D) transferring, storing, or displaying lab data and results
  unless the function interprets or analyses them, (E) some clinical decision
  support for health care professionals.
- The (E) exclusion does not cover software that acquires, processes, or
  analyses medical images or signals, and it requires that a professional can
  independently review the basis for the recommendation. Patient-facing
  decision support does not meet it.
- FDA guidance documents to check: *Clinical Decision Support Software*,
  *General Wellness: Policy for Low Risk Devices*, *Policy for Device Software
  Functions and Mobile Medical Applications*.

## Open questions to state, not resolve

- "Commercial activity" for free tools shared among private individuals with no
  organisation behind them. App stores, ads, donations, sponsorship, or an
  association behind the tool make it much more likely to count (Blue Guide
  2022, section 2.2).
- Publication of source code only, versus running a service.
- Borderline wording such as "track", "insights", or "coach" where the output
  edges toward personal health recommendations.
