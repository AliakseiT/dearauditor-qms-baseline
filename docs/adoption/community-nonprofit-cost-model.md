# Cost model: community and non-profit manufacturer, US and EU

Checked on 4 December 2026. Fees change every year; check the sources before
relying on a number. This note supports the
[Community and non-profit manufacturer](profiles.md#community-and-non-profit-manufacturer)
profile. It is not regulatory or financial advice.

Each figure is marked **verified** (read in the source on the date above) or
**estimate** (arithmetic or an assumption, shown with its inputs). US figures
are in USD and EU figures in EUR; they are not converted.

## The example

A US non-profit has an FDA-cleared app that controls an insulin pump from CGM
readings, built from an open community project, and wants to add the EU. This
is modelled on Tidepool Loop, but it is a hypothetical: Tidepool has published
no cost figures, and nothing here describes its actual spending.

Facts about Tidepool Loop (verified):

- 510(k) K203689, Traditional 510(k), received 17 December 2020, cleared
  23 January 2023, about 25 months.
  [FDA database](https://www.accessdata.fda.gov/scripts/cdrh/cfdocs/cfPMN/pmn.cfm?ID=K203689)
- Product code QJI, 21 CFR 862.1356, interoperable automated glycemic
  controller (iAGC), class II with special controls. Predicate: Tandem
  Control-IQ, K200467. [510(k) summary](https://www.accessdata.fda.gov/cdrh_docs/pdf20/K203689.pdf)
- Tidepool is a 501(c)(3) non-profit. Total expenses in its Form 990 filings
  were USD 5.5M to 11.3M a year between fiscal years 2020 and 2025.
  [ProPublica Nonprofit Explorer](https://projects.propublica.org/nonprofits/organizations/462302287)

Likely EU class: IIb. Software that drives a device takes the device's class
(MDR Annex VIII, implementing rule 3.3), and an insulin pump is an active device
that administers a medicine in a potentially hazardous way (Rule 12, class IIb).
MDCG 2019-11 also lists insulin dose software as class IIb. This is a working
assumption for the cost model; the manufacturer classifies, and the notified
body checks.

## Where the money goes

Most of the cost is people, not fees. In the MedTech Europe 2024 survey,
personnel was about 90% of first-year MDR cost and notified-body fees about 7%
(verified,
[report](https://www.medtecheurope.org/wp-content/uploads/2025/01/mte_report_ivdr_mdr_2024-v7.pdf)).
The work below is needed for both markets and is not priced here:

- an ISO 13485 QMS (the FDA QMSR has incorporated ISO 13485 since 2 February
  2026, 89 FR 7496);
- IEC 62304 software lifecycle, ISO 14971 risk management, IEC 62366-1
  usability with a summative study, cybersecurity;
- clinical evidence and post-market surveillance.

The baseline reduces the QMS part of this work. It does not reduce the
clinical, usability, or verification work.

## US-only costs

| Item | Amount | Status |
|---|---|---|
| 510(k) review fee, FY2027 | USD 28,653 standard; USD 7,163 small business (gross receipts of USD 100M or less) | verified, [91 FR 48134](https://www.federalregister.gov/documents/2026/07/30/2026-15335/medical-device-user-fee-rates-for-fiscal-year-2027) |
| De Novo fee, FY2027, if no predicate exists | USD 191,020 standard; USD 47,755 small business | verified, same notice |
| Annual establishment registration, FY2027 | USD 13,785, no small-business rate | verified, same notice |
| Non-profit fee waiver | none in the notice; small-business rates depend on receipts only | verified, same notice |
| Notified body, authorised representative, translations | none for a US manufacturer selling in the US | US law has no equivalent duty |

First-year US-only fees for a small business: about USD 21,000 (510(k) plus
registration); then USD 13,785 a year. **Estimate**, from the verified fees.

## EU-only costs

Notified-body fees, from published list prices (verified, EUR excluding VAT):

| Notified body, list | Application | Audit, per auditor-day | Technical documentation review |
|---|---|---|---|
| [BSI](https://www.bsigroup.com/siteassets/pdf/en/insights-and-media/insights/brochures/bsi-md-conformity-assessment-services-and-fees-mdr-eur-en-gb.pdf), effective 1 January 2026 | 3,024 to 6,048 | 2,290 | 4,032 per day, normally 4 to 12 days |
| [NSAI](https://nsai.ie/images/uploads/medical-devices/Updated_pricelist_2024_online_version_20250307.pdf), effective 11 November 2024 | 3,500 | 3,000 | 3,250 per day, 19,500 to 75,000 per file; clinical evaluation review 4,050 per day |
| [CMI](https://cmi.gov.cz/sites/all/files/public/download/Sluzby_oznameneho_subjektu/MDR/P04B_880-MP-A003_Price%20list%20CMI%20Medical_26-001.pdf), 2026 | 1,080 | 1,495 | 265 per hour for class IIb |

**Estimate** for the example, at these list prices. Assumptions: 6 to 10
auditor-days for the initial QMS audit; 8 to 12 days of technical documentation
review for a new class IIb dosing system; 3 to 6 days of clinical evaluation
review; 3 to 5 auditor-days of surveillance a year.

| | First certification | Each following year |
|---|---|---|
| Notified-body fees | EUR 50,000 to 140,000 | EUR 15,000 to 35,000, plus an unannounced audit at least once in five years |
| Time to certificate | 13 to 18 months at most notified bodies for a new MDR QMS certificate (verified, [18th notified body survey](https://ppri.goeg.at/system/files/inline-files/2025-10_18NBSurvey_MD_IVD_MDAvailabilityStudy.pdf)) | |

Other EU-only items, with no verified price. Get quotes:

- **EU authorised representative.** A manufacturer outside the EU must appoint
  one (MDR Art. 11). The representative is jointly and severally liable with
  the manufacturer for defective devices (Art. 11(5)), so expect its fee to
  follow the device's risk.
- **Clinical evaluation report, PMCF plan, and a periodic safety update report
  every year** for class IIb (MDR Art. 61, Art. 86). The EU has no predicate
  route. Claiming equivalence to another maker's device needs access to that
  maker's technical documentation, so the evaluation will mostly rest on the
  manufacturer's own clinical data.
- **Translations** of the instructions and user interface into the languages
  that each member state requires.
- **Liability cover** proportionate to risk class and size (MDR Art. 10(16)).
  The MDR sets no amount.
- **Pump and CGM interoperability.** The US iAGC special controls set out how a
  software-only controller works with other makers' pumps and sensors. The EU
  has no equivalent framework; the contracts and technical interfaces with
  pump and sensor makers are an open cost item.

## Product liability for open source

Directive (EU) 2024/2853 applies to products placed on the market or put into
service after 9 December 2026 and treats software as a product (Art. 2(1),
Art. 4(1)). It does not apply to free and open-source software developed or
supplied outside the course of a commercial activity (Art. 2(2)). Recital 14
says supply by non-profit organisations is in principle not a business-related
context, unless it occurs in the course of a commercial activity, for example in
exchange for a price or for personal data used for other purposes. Under
recital 15, when a manufacturer integrates such software into a product it
supplies commercially, the manufacturer can be liable for the software's
defects, and the original developer is not. All verified,
[official text](https://publications.europa.eu/resource/celex/32024L2853).

This fits the profile's model: the community project is outside, and the
manufacturer who releases the certified build carries the liability.

## If the MDR revision is adopted as proposed

The Commission proposal COM(2025) 1023 (16 December 2025) is not law. On 4 December
2026 the Parliament had not yet adopted its position
([procedure file](https://oeil.europarl.europa.eu/oeil/en/procedure-file?reference=2025/0404(COD))). As proposed (verified
in the text,
[main act](http://publications.europa.eu/resource/cellar/aeac54e6-dbdd-11f0-8da2-01aa75ed71a1.0001.02/DOC_1),
[annexes](http://publications.europa.eu/resource/cellar/aeac54e6-dbdd-11f0-8da2-01aa75ed71a1.0001.02/DOC_2)):

- notified bodies must cut fees by at least 50% for micro enterprises and at
  least 25% for small enterprises (Recommendation 2003/361/EC), and by at least
  50% for orphan devices;
- Art. 10(16) on liability cover is deleted;
- certificates no longer expire after five years, and class IIa and IIb
  technical documentation is assessed for a representative device;
- Rule 11 is rewritten so that software starts at class I, with higher classes
  by the severity of the situation.

For the example, the class stays IIb through implementing rule 3.3, which the
proposal does not change. Whether a Tidepool-sized non-profit is a small
enterprise (fewer than 50 staff, and turnover or balance sheet of EUR 10M or
less) depends on figures not checked here. The SME definition covers any entity
engaged in an economic activity, whatever its legal form, so a non-profit can
qualify.

## Summary for the example

| | US (already cleared) | EU, added |
|---|---|---|
| Regulator or notified-body fees, first year | about USD 21,000 | EUR 50,000 to 140,000 |
| The same, each following year | USD 13,785 | EUR 15,000 to 35,000 |
| Structural extras | none | authorised representative, translations, annual safety report, liability cover |
| Time | 25 months for Tidepool Loop | 13 to 18 months for most notified bodies, after the dossier is ready |

All totals are **estimates**. The people who build and maintain the evidence
cost more than either column.

## Not checked

- Fees of notified bodies other than BSI, NSAI, CMI, SGS, and Eurofins.
- Authorised representative, translation, and insurance prices.
- Tidepool's staff numbers and its partners' current integrations.
- FDA inspection frequency.
