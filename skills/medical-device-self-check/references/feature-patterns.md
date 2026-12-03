# Feature patterns

Typical EU outcomes for common features. The intended purpose and the actual
behaviour decide each case; use this table as a starting point, not as an
answer. "MDCG" means MDCG 2019-11 rev.1.

| Feature | Typical verdict | Why, and what would change it |
|---|---|---|
| Appointment booking, rescheduling, reminders of appointments | Not a device | Administrative. Changes if it decides urgency or who gets seen first for a medical reason. |
| Diary or log (symptoms, mood, food, sleep) shown back as entered | Not a device | Storage and display. Changes once it scores, interprets, or alerts. |
| Charts of the user's own wearable or meter data, no interpretation | Not a device on its own | Display. Changes with trend warnings, abnormality detection, or "you should" messages. MDCG lists trend analysis and personalised risk for self-test meters as device software. |
| General education about a condition, test, or drug | Not a device | Not about a specific person. Changes when the text is selected or written for this person's values or symptoms. |
| Medication list and reminders at the times the user entered | Not a device on its own | Storage and reminders. Changes when it suggests doses, timing changes, or checks interactions for this person (Snitem, CJEU C-329/16). |
| Drug interaction or contraindication check for a person's medication list | Device | Snitem; MDCG EHR example. |
| Dose calculator or dose adjustment advice (insulin, anticoagulants) | Device | MDCG examples. Often class IIb under Rule 11 because a wrong dose can seriously harm. |
| Symptom checker that suggests possible conditions or how urgently to seek care | Device | Diagnosis or triage for a specific person. |
| LLM chat that answers general health questions without using personal data | Borderline | Depends on whether answers become personal recommendations. Personal data in context, or answers like "in your case", push it to device. |
| LLM chat that reads the person's data and explains what it means for them | Device | Interpretation for a specific person. Lab data makes it IVD software. |
| Plain-language rewrite of a doctor's letter, no added meaning | Borderline, leaning not a device | Pure translation of existing content. Changes as soon as it adds interpretation, advice, or emphasis that was not in the source. |
| Lab report: values, units, reference ranges, high/low flags | Borderline in consumer apps | MDCG treats comparison with limits set by the user (the lab) as not IVD. If the app sets the limits or adds meaning, it moves toward IVD software. The US treats flags differently. |
| Lab report plus "what this means for you" | Device (IVD) | Interpretation of specimen results for a specific person. |
| Mood questionnaire with a depression or anxiety score | Device | MDCG: scoring depression is class IIb under Rule 11(a). |
| Exercises or content chosen based on the person's symptoms to reduce them | Device | MDCG depression app example. |
| Fertility or cycle status (fertile / not fertile today) | Device | MDCG example, class I under Rule 11(c); contraception claims make it IIb (Rule 15). |
| Fitness, steps, general sleep or stress tips for healthy people | Not a device | Wellness, as long as no disease or condition is targeted. |
| Peer community, forum, sharing experiences | Not a device | Communication between people. Changes if the product itself generates personal medical recommendations inside it. |
| Exporting or sending data to a clinician or an EHR | Not a device on its own | Communication. MDCG: communication modules alone are not device software. |
| Alerts to a carer or clinician when readings cross a threshold | Device | Monitoring for a medical purpose. Rule 11 class IIa or higher. |
