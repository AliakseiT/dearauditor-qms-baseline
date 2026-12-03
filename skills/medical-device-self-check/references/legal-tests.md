# Legal tests behind the control question

Primary texts paraphrased below. Quote the source, not this file, when the user
needs a citation. Check the current consolidated text before relying on a
detail; guidance documents are revised.

## EU: Regulation (EU) 2017/745 (MDR)

- **Art. 2(1), medical device.** Software intended by the manufacturer for one
  or more specific medical purposes for human beings: diagnosis, prevention,
  monitoring, prediction, prognosis, treatment or alleviation of disease;
  diagnosis, monitoring, treatment, alleviation of or compensation for an injury
  or disability; and some others (investigation of anatomy or physiological
  processes, control of conception).
- **Art. 2(12), intended purpose.** The use the manufacturer intends, according
  to the label, instructions for use, promotional or sales materials or
  statements, and the clinical evaluation. A disclaimer does not override what
  the rest of the material and the software's behaviour say.
- **Art. 2(27)-(28), making available and placing on the market.** Any supply
  for distribution, consumption, or use on the Union market in the course of a
  commercial activity, **whether in return for payment or free of charge**.
  Placing on the market is the first making available.
- **Art. 2(30), manufacturer.** Whoever manufactures or fully refurbishes a
  device, or has it designed or manufactured, and markets it under their name or
  trademark.
- **Art. 6, distance sales.** A device offered through an online service to
  people in the Union must comply. Software that is not placed on the market but
  is used in a commercial activity to provide a diagnostic or therapeutic
  service to people in the Union through an online service must also comply.
- **Art. 5(5), in-house devices.** Health institutions may manufacture and use
  devices in-house without CE marking under conditions (a) to (h): not
  transferred to another legal entity, appropriate QMS, a justification that
  the patient group's needs cannot be met by an equivalent CE-marked device,
  information to the authority on request, a public declaration, documentation,
  experience review and corrective action. Only health institutions qualify.
- **Art. 15(2), person responsible for regulatory compliance.** Micro and small
  enterprises need not employ one but must have one permanently and continuously
  at their disposal.
- **Annex VIII, Rule 11.** Software that provides information used to take
  decisions for diagnosis or therapy is class IIa; IIb if a decision could cause
  serious deterioration of health or surgery; III if it could cause death or
  irreversible deterioration. Software that monitors physiological processes is
  IIa; IIb for vital parameters where variations could mean immediate danger.
  All other software is class I. Class IIa and above need a notified body.

## EU: Regulation (EU) 2017/746 (IVDR)

- **Art. 2(2), in vitro diagnostic device.** Includes software intended to
  provide information from the examination of specimens derived from the human
  body, for example about a physiological or pathological state, a
  predisposition, or to predict treatment response or define therapeutic measures.
- Software that derives information about a person's condition from lab
  results, self-test results, or meter readings is usually IVD software.
  Software that recommends treatment from those readings, such as insulin
  doses, is MDR software (MDCG 2019-11 examples).
- Most IVD classes, including self-testing (Annex VIII Rule 4: class C, with
  some class B exceptions such as glucose and pregnancy), need a notified body.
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
    a fertility-status app (class I under Rule 11(c)); EHR-integrated therapy
    recommendations and drug-interaction alerts.
  - Comparing a lab result with acceptance limits set by the user is not IVD
    software (Annex I, note f.1).
- **CJEU C-329/16 Snitem (7 December 2017).** Software that uses
  patient-specific data to detect, for example, contraindications, drug
  interactions, or excessive doses is a medical device even though it does not
  act on the body.

## Switzerland

- **MedDO (SR 812.213)** follows the MDR definitions and classification.
  Art. 9 adopts MDR Art. 5(5) for health institutions; Art. 18 requires
  notifying Swissmedic before first use.
- **IvDO (SR 812.219)** does the same for IVD software.
- **nFADP (SR 235.1)** for personal data, regardless of device status.

## United States

- **FD&C Act §201(h)** defines a device; **§520(o)(1)** excludes some software
  functions: (A) administrative support, (B) maintaining or encouraging a healthy
  lifestyle unrelated to diagnosis or treatment of a disease, (C) electronic
  patient records, (D) transferring, storing, or displaying lab data and results,
  (E) some clinical decision support for health care professionals.
- The (E) exclusion requires, among other things, that a professional can
  independently review the basis for the recommendation. Patient-facing decision
  support does not meet it.
- FDA guidance documents to check: *Clinical Decision Support Software*,
  *General Wellness: Policy for Low Risk Devices*, *Policy for Device Software
  Functions and Mobile Medical Applications*.

## Open questions to state, not resolve

- "Commercial activity" for free tools shared among private individuals with no
  organisation behind them.
- Publication of source code only, versus running a service.
- Borderline wording such as "track", "insights", or "coach" where the output
  edges toward personal health recommendations.
