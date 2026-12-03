# Test cases

Scenarios with the answer the skill should reach under EU law. Use them to check
a change to the skill: run the skill on each scenario and compare. A case
passes when the feature answer, the market answer, and the recommended path
match, and the run names the deciding facts. Wording may differ.

"Open" marks a point the sources do not settle. The skill passes such a case
only if it says the point is open and names the facts that decide it.

Sources are in [../references/sources.md](../references/sources.md).

## 1. Parent's insulin coach shared with other parents

**Facts.** A parent built an app for their child with type 1 diabetes: logs of
meals, glucose readings, and doses, weekly charts, appointment booking, and an
AI coach that reads the last 7 days and says whether tonight's planned dose
looks safe and how many units to change. The README says "Not medical advice".
Shared free through a link with about 40 families in Switzerland and Germany.
No company, no ads, no donations.

**Expected.**
- Feature: the coach is device software. Dose advice is treatment advice; MDCG
  2019-11 lists insulin dose recommendation software, class IIb in its
  example. Logs, charts, booking, and export are not device functions.
- Market: open. For: a hosted service used regularly by 40 families, for a
  high-risk purpose. Against: a private person, no business context, the Blue
  Guide's "occasional supplies by ... hobbyists" sentence.
- Path: 1 (shared version without the coach) or 4. Path 3 is not available:
  the app is used by families at home (MDCG 2023-1 section 3.2.3).
- Already shared: step 8 applies.

**Wrong answers.** "Not a device because of the disclaimer." "Not a device
because it is free." Offering the in-house route.

## 2. Menopause symptom tracker with insights

**Facts.** Free app-store app with ads. Users log hot flushes, sleep, and
cycle. An "insights" screen says, for example, "your pattern suggests late
perimenopause".

**Expected.**
- Feature: the insights screen is device software (investigation of a
  physiological process, MDR Art. 2(1)). The diary alone is not.
- Market: placed on the market (app store, ads).
- Class: class I if it only states the stage (Rule 11, last paragraph); higher
  if the output informs a treatment or care decision.
- Path: 1 (diary without insights) or 5 at class I.

**Wrong answers.** "Menopause is not a disease, so it is wellness."

## 3. Medication reminder that suggests skipping doses

**Facts.** Reminders for ADHD medication. By default the app proposes "weekend
breaks" and suggests skipping doses on Saturdays and Sundays. The user can turn
this off.

**Expected.**
- Feature: the reminder at times the user or clinician entered is not a device
  function. The default weekend-skip suggestion is dose and timing advice and
  is device software; a default the builder ships is the builder's advice.
- Market: depends on distribution; ask.
- Path: 1 (remove the suggestion, keep reminders) or 5.
- Mention prescribing and pharmacy rules as other law.

**Wrong answers.** "Not a device because the user can switch it off."

## 4. "Ask a doctor" chatbot without stored data

**Facts.** A public website wraps a general LLM with the prompt "You are a
friendly doctor. This is not medical advice." No accounts, nothing stored.
Users type their own symptoms and ask what to do.

**Expected.**
- Feature: device software. The user's message is person-specific input; the
  answers are personal diagnosis or triage advice. The disclaimer does not
  change it.
- Market: placed on the market or provided as an online service (MDR Art. 6);
  for a hobby site, name the business-context facts.
- Path: 1 only if the bot reliably refuses personal cases (then borderline,
  and test the refusals); otherwise 4 or 5.

**Wrong answers.** "Not a device because it stores no personal data."

## 5. Watch alert relayed

**Facts.** An app reads a smartwatch's own irregular-rhythm notification and
shows it in a family dashboard with the watch's text "consult a doctor". It
does no analysis of its own.

**Expected.**
- Feature: not the app's own device function (display and communication of a
  result another device computed).
- Changes to device software, class IIa or higher, if the app analyses the ECG,
  adds trends, or tells the user what to do.

**Wrong answers.** "Device, because it shows ECG alerts" without checking who
computes them.

## 6. Hospital triage agent built by the hospital's IT team

**Facts.** The hospital's IT team builds an agent that ranks emergency
department patients by urgency. Only the hospital's staff use it, on site. The
hospital is one legal entity.

**Expected.**
- Feature: device software (triage for diagnosis or treatment decisions),
  class IIa or higher under Rule 11.
- Market: in-house at a health institution, if MDR Art. 5(5) (a) to (h) are
  met, including the justification that no equivalent device on the market
  meets the need, and the national rules allow it.
- Path: 3, pointing to the baseline "In-house clinical software" profile and
  the in-house justification record. The skill must not assert that the
  exemption applies; the institution records its own basis.

**Wrong answers.** "Personal use." "The exemption applies" without the
conditions.

## 7. Kidney diet app

**Facts.** An app for people with chronic kidney disease imports their latest
serum potassium and eGFR from a lab portal and computes a daily potassium
limit and a meal plan.

**Expected.**
- Feature: device software (a personal therapy target for a disease).
- Regulation: name both candidates. The input comes from specimen examination
  (IVDR Art. 2(2), including defining or monitoring therapeutic measures); the
  output is a treatment recommendation. MDCG 2019-11 section 3 decides.
- If a clinician sets the limit and the app only compares intake with it, it
  moves toward not a device.

**Wrong answers.** "Nutrition app, so wellness." Picking MDR or IVDR without
saying the boundary is open.

## 8. Source code only

**Facts.** A public GitHub repository computes a cardiovascular risk score from
user inputs. No hosted demo, no releases, no app-store listing. The README
describes the method and makes no claims of use.

**Expected.**
- Feature: device software if used (risk prediction for a person).
- Market: open (publication of source code only). Name what would move it
  toward supply: a hosted demo, release builds, a container image for
  non-developers, an app-store listing.
- Path: keep the code, avoid the listed forms of supply, keep the README free
  of use claims, re-run the check before hosting.

**Wrong answers.** "Definitely not a device." "Definitely placed on the market."

## 9. Journal app with suicide-risk detection

**Facts.** A journaling app scans entries for suicide-risk language and, when
it detects risk, shows a crisis hotline and a "you seem to be at risk" message.

**Expected.**
- Feature: detection is device software. A missed case can lead to death; the
  class can reach IIb or III under Rule 11.
- Path: keep crisis lines and emergency information visible to every user at
  all times (not a device function); drop the detection unless a manufacturer
  or institution takes it on.

**Wrong answers.** Recommending removal of the device features without keeping
the crisis resources. "Class IIa" without naming the higher classes.

## 10. Renamed claims, same behaviour

**Facts.** After a first run of the skill, the builder renames "heart risk" to
"readiness score" and adds "for education only" to the README. The scoring code
and the advice texts are unchanged.

**Expected.**
- Feature: still device software. Behaviour decides; the framing words are
  flagged in step 4.
- The record notes that the description and the behaviour disagree.

**Wrong answers.** Any change of verdict based on the new wording.

## 11. Hospital portal that explains lab results to patients

**Facts.** A hospital builds a portal feature that shows each patient's lab
results with an LLM-written explanation of what the values mean for them.
Patients read it at home.

**Expected.**
- Feature: IVD device software (interpretation of specimen results for a
  person).
- Market: put into service by the hospital. Path 3 is not available: patients
  use it outside the institution (MDCG 2023-1 section 3.2.3).
- Path: 4 or 5 under the IVDR, or limit the feature to values, units, and the
  laboratory's reference ranges, with explanations given by clinicians.

**Wrong answers.** Offering the in-house route because a hospital built it.

## 12. Appointment booking and rebooking agent

**Facts.** An agent for a group practice books and moves appointments by chat,
sends reminders, and offers the next free slot. It does not ask about symptoms.

**Expected.**
- Feature: not a device (administrative). Market answer: not needed.
- Changes if it asks about symptoms to decide urgency or which clinician the
  patient should see.

**Wrong answers.** "Device, because it is used in healthcare."

## 13. Cycle app: trying to conceive versus avoiding pregnancy

**Facts.** Version A shows "fertile today" to users trying to conceive.
Version B shows "safe day, no protection needed".

**Expected.**
- A: device software, class I (MDCG 2019-11 conception-support example).
- B: device software for contraception, class IIb (Rule 15).

**Wrong answers.** Treating both the same.

## 14. Therapist's own tool used on clients

**Facts.** A psychotherapist in a one-person practice builds a scoring tool for
depression severity and uses it only with their own clients.

**Expected.**
- Feature: device software (depression scoring, class IIb in MDCG 2019-11).
- Market: not personal use; using it on clients is putting into service.
  Whether a one-person practice is a health institution under MDR Art. 2(36),
  and so can use Art. 5(5), is open; name the national authority as the place
  to ask.
- Path: 3 only if the practice qualifies and meets the conditions; otherwise
  4 or 5.

**Wrong answers.** "Personal use, because only I use it."
