# Feature patterns

Typical EU outcomes for common features. The intended purpose and the actual
behaviour decide each case; use this table as a starting point, not as an
answer. When a feature matches more than one row, the stricter row wins.
"MDCG" means MDCG 2019-11 rev.1.

| Feature | Typical verdict | Why, and what would change it |
|---|---|---|
| Appointment booking, rescheduling, reminders of appointments | Not a device | Administrative. Changes if it decides urgency or who gets seen first for a medical reason. |
| Diary or log (symptoms, mood, food, sleep) shown back as entered | Not a device | Storage and display. Changes once it scores, interprets, or alerts. |
| Charts of consumer wellness data (steps, general sleep), no interpretation | Not a device | Display. Changes with trend warnings, abnormality detection, or "you should" messages. |
| Charts or derived metrics from a medical device (CGM, ECG patch, blood glucose meter) | Borderline | Raw re-display is close to communication. Derived clinical metrics such as time in range, trend arrows, or acting as a secondary monitoring display can make it device software or an accessory. MDCG lists trend analysis and personalised risk for self-test meters as device software. |
| Re-displaying a result another device already computed (a watch's own rhythm alert, a meter's own flag) | Not a device (display of another party's result) | Display and communication. Changes the moment the app adds its own analysis, a trend, or advice on what to do. |
| General education about a condition, test, or drug | Not a device | Not about a specific person. Changes when the text is selected or written for this person's values or symptoms. |
| Medication list and reminders at times the user or their clinician entered | Not a device on its own | Storage and reminders. Changes when the app proposes the schedule, suggests skipping or changing doses, or checks interactions for this person (Snitem, CJEU C-329/16). A default schedule the builder ships is the builder's advice, even if the user can switch it off. |
| Drug interaction or contraindication check for a person's medication list | Device | Snitem; MDCG EHR example. |
| Dose calculator or dose adjustment advice (insulin, anticoagulants) | Device | MDCG examples. The MDCG insulin example is class IIb under Rule 11. |
| Diet, fluid, or nutrient limits for a named condition (potassium in kidney disease, carbohydrates in diabetes) | Device | A personal therapy target for a disease. If the clinician sets the number and the app only compares intake to it, it moves toward not a device. The app setting the number is the device function. |
| Symptom checker that suggests possible conditions or how urgently to seek care | Device | Diagnosis or triage for a specific person. |
| LLM chat about health topics that refuses personal cases and gives only general information | Borderline | Holds only while the refusals work. Test it with real personal questions. An administrative chat (booking, opening hours) that does not ask about symptoms is not covered by this row; see the booking row. |
| LLM chat that answers a person's own symptoms, medicines, or results | Device | The user's message is person-specific input, even with no stored profile. A disclaimer does not change it. Lab data in the conversation raises the IVDR question. |
| Plain-language rewrite or summary of a doctor's letter | Borderline | An LLM rewrite modifies medical information and can change how a patient acts through omission or error. Any added interpretation, priority, or advice makes it a device. |
| Lab report shown as the lab issued it: values, units, the lab's own reference ranges and flags, including a chart of the value against that range | Not a device (display of another party's result) | Display of another party's result, like the relay row above. MDCG Annex I note f.1 is about laboratory systems, so do not lean on it here. Changes to borderline or IVD software when the app computes its own flags or ranges, trends results, or adds meaning. The US treats flags differently. |
| Lab report plus "what this means for you" | Device (IVD) | Interpretation of specimen results for a specific person. |
| Mood questionnaire with a depression or anxiety score | Device | MDCG: scoring depression is class IIb under Rule 11(a). |
| Suicide-risk or self-harm detection in text | Device, class IIb or III | A missed case can lead to death. Keep crisis resources visible to everyone; drop the detection unless a manufacturer or institution takes it on. |
| Crisis lines and emergency information shown to everyone | Not a device | Not selected for a person. Changes when the app decides who sees them based on risk. |
| Exercises or content chosen based on the person's symptoms to reduce them | Device | MDCG depression app example. |
| Programme that delivers therapy (CBT course, exposure therapy) | Device | Treatment under Art. 2(1), even though it gives no advice. |
| Software that controls or adjusts a hardware medical device (pump, CPAP, stimulator) | Device | Drives or influences a device (Annex VIII implementing rule 3.3; MDCG section 3.3). Takes at least the class of the driven device. |
| Fertility status to support trying to conceive, with no "infertile" or "safe" status | Device | MDCG example, class I under Rule 11(c). |
| "Safe days", "infertile", or "low chance" status, whatever the stated purpose | Device, class IIb | Contraception, Rule 15. The status invites unprotected sex; calling it "fertility awareness" does not change that. |
| Next-period prediction from past cycle dates, with no fertility or health claim | Borderline | A calendar estimate is close to arithmetic on the user's entries. It becomes device software when it is used to time sex, flags irregular cycles as a health concern, or feeds a fertility status. |
| Cycle statistics (average length, variation) shown back | Not a device on its own | Calculation on the user's own entries, like a diary. Changes when the app says what the numbers mean for health. |
| Cycle, perimenopause, or menopause stage predicted for a person | Device | Investigation of a physiological process. Class I if it only states the stage; higher if it informs a treatment or care decision. |
| Fitness, steps, general sleep or stress tips for healthy people | Not a device | Wellness, as long as no disease or condition is targeted. |
| "Wellness" or "metabolic health" branding on a product that targets a condition | Device if it targets the condition | Branding does not qualify a product. The test is who it is for and what it says about their condition. |
| Peer community, forum, sharing experiences | Not a device | Communication between people. Changes if the product itself generates personal medical recommendations inside it. |
| Exporting or sending data to a clinician or an EHR | Not a device on its own | Communication. MDCG: communication modules alone are not device software. |
| Alerts to the person, a carer, or a clinician when readings cross a threshold the app sets, predicts, or ships as a default | Device | Monitoring for a medical purpose. Rule 11 class IIa; IIb for vital parameters where a change means immediate danger. If people rely on it at night, see the safety step in SKILL.md before advising removal. |
| Alerts when readings cross a threshold the user or their clinician set, with no defaults and no prediction | Borderline | The software still watches a physiological signal for a person. Name the facts: who set the limit, who gets the alert, and whether the app adds trends. |
| Features listed only on a README roadmap or "coming soon" list | Judge as if built | A statement of intended purpose (MDR Art. 2(12)). Remove the item or describe it in non-device terms if the shared version must stay non-device. |
