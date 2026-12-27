# DearAuditor Open QMS Baseline System Architecture

## 1. TL;DR
- GitHub is the canonical controlled surface for both content and workflow execution.
- this upstream baseline repository governs the QMS baseline; product/study execution records may live in designated repositories that reuse the same templates and signature model.
- PR review on a specific head SHA is the approval boundary before merge.
- Post-merge attestation is the formal electronic signature manifestation step.
- Immutable GitHub Releases are the long-term evidence package for records and QMS releases.
- Manual and fallback workflows exist, but the preferred operating path is the automated GitHub-native flow.

## 2. What This Document Covers
This document describes how the QMS operates as a system: where controlled content lives, which GitHub Actions enforce policy, how signatures and publication work, and where the external trust boundaries are. Process rules remain in the SOPs and WIs; this document explains the platform behavior around them.

## 3. Architecture Overview
DearAuditor Open QMS Baseline is a GitHub-native QMS operating model built from:
- controlled content in `qm/`, `sops/`, `matrices/`, selected company-level records, reusable templates, and `.github/`
- GitHub Issues for planning and coordination
- GitHub Pull Requests for controlled review and approval
- GitHub Actions for policy evaluation, signing orchestration, training automation, and immutable publication
- GitHub Releases for immutable record and QMS release packaging
- a signature worker, hosted on Cloudflare Workers, Google Cloud, AWS, Azure, or a Docker host, for the primary post-merge signature ceremony

The canonical controlled reading surface remains GitHub at the approved commit or tag. QMS releases are formalized by tags matching `QMS-YYYY-MM-DD-RNNN`.

For open-source distribution, this repository acts as the public upstream baseline. Adopting companies are expected to bootstrap a private repository from a selected upstream baseline ref and then pull later upstream changes through explicit upgrade PRs. The sync boundary is defined in [`distribution-map.json`](../../distribution-map.json), and the operational entry points are documented in [`../open-source/README.md`](../open-source/README.md).

## 4. Core Components
| Component | Role in the architecture |
|---|---|
| GitHub repository (`AliakseiT/dearauditor-qms-baseline`) | System of record for QMS procedures, matrices, workflow definitions, reusable templates, and selected company-level records. |
| `distribution-map.json` + `tools/` | Defines which paths remain upstream-owned, which files are bootstrapped as company-owned, and which repo settings must exist in downstream adopters. |
| GitHub Issues | Planning and intake layer for CAPA, audit, risk, training, V&V, release, complaint, PMS, and change activities. |
| GitHub Pull Requests | Controlled review, approval, and merge boundary for QMS document and record changes. |
| GitHub Actions | Policy evaluation, reviewer assignment, signature orchestration, training automation, publication, and maintenance jobs. |
| GitHub Releases | Immutable publication surface for quality records and formal QMS release packages. |
| Signature worker (Cloudflare Workers, Google Cloud, AWS, Azure, or Docker) | External signer UI and OAuth and PIN or passkey ceremony for the primary electronic-signature path. |
| GitHub OAuth App | Verifies signer GitHub identity for the signature worker. In adopter deployments, this app registration belongs to the adopting company's GitHub organization or account. |
| GitHub App token | Required for signature-attestation comments, PR automation, and merges, including PRs that modify workflow files. In adopter deployments, this GitHub App belongs to the adopting company's GitHub organization or account and is installed only on the adopter-controlled repositories that need it. |
| Signer registry (`matrices/signer_registry.json`) | Source for resolved signatory legal names and job titles in attestation output. |

## 5. Primary Data Flows
1. A QMS activity starts from an issue, a release tag, or a manual workflow dispatch.
2. Controlled changes are implemented on a branch and proposed through a pull request.
3. Gate workflows evaluate approval and structural rules on the PR and can drive auto-merge behavior where repository settings allow enforcement.
4. Once merged, post-merge workflows request signatures, maintain PR signature-status labels, collect attestations, and publish immutable record evidence for execution records maintained in the target repository.
5. Release-plan attributed PRs that carry approved QMS release notes and complete PR signatures publish the formal `QMS-*` tag at the merge commit.
6. Training automations derive additional work items from released or merged state.
7. Formal QMS releases package the approved repository state as a GitHub Release on the QMS tag.

For private adopter repos, the additional operating flow is:

8. A company bootstraps a private adopter repo from a selected upstream baseline ref using `tools/bootstrap_company_repo.sh`.
9. Company-owned matrices and operational records are tailored locally and validated before first use.
10. Later upstream changes are proposed into the adopter repo by `tools/open_upstream_upgrade_pr.sh`, which updates only upstream-owned paths and records the proposed baseline in `adoption/upstream-baseline.json`.

## 6. Automation Map
The current workflow topology is summarized below.

```mermaid
flowchart LR
  subgraph triggers["Primary Triggers"]
    pr_open["pull_request<br/>(open/update)"]
    pr_review["pull_request_review"]
    pr_closed["pull_request<br/>(closed)"]
    qms_tag["push tag<br/>(QMS-YYYY-MM-DD-RNNN)"]
    issue_events["issues / issue_comment"]
    manual["workflow_dispatch"]
  end

  subgraph pr_controls["1 PR Controls and Approval Gates"]
    w11["1.1 auto assign signatory reviewers<br/>1.1_auto_assign_signatory_reviewers.yml"]
    w12["1.2 required reviewer approval gate<br/>1.2_required_reviewer_approval_gate.yml"]
    w13["1.3 auto merge after signatory approvals<br/>1.3_auto_merge_after_signatory_approvals.yml"]
    w14["1.4 qms content gate<br/>1.4_qms_content_gate.yml<br/>Includes risk-record schema validation"]
    w15["1.5 PR description gate<br/>1.5_pr_description_gate.yml"]
    w16["1.6 release evidence gate<br/>1.6_release_evidence_gate.yml<br/>Report mode for release notes"]
    w17["1.7 signature service checks<br/>1.7_signature_service_checks.yml"]
    w18["1.8 workflow script checks<br/>1.8_workflow_script_checks.yml"]
  end

  subgraph signature_pub["2 Signature and Publication Gates"]
    w21["2.1 PR signature request gate<br/>2.1_pr_signature_request_gate.yml"]
    w26["2.6 PR signature label reconciliation<br/>2.6_pr_signature_label_reconciliation.yml"]
    signer_ui["Signature worker<br/>(self-hosted or Cloudflare + GitHub OAuth + PIN or passkey)"]
    w24["2.4 signature attestation title page<br/>2.4_signature_attestation_title_page.yml"]
    w22["2.2 publish QMS records<br/>2.2_publish_qms_records.yml"]
    w23["2.3 publish QMS release<br/>2.3_publish_qms_release.yml"]
    w27["2.7 QMS release signature flow<br/>2.7_qms_release_signature_flow.yml"]
    w28["2.8 publish QMS release tag<br/>2.8_publish_qms_release_tag.yml"]
  end

  subgraph training["3 Training Lifecycle"]
    w31["3.1 release training diff<br/>3.1_release_training_diff.yml"]
    w32["3.2 training issue signature flow<br/>3.2_training_issue_signature_flow.yml"]
    w33["3.3 refresh training status PR<br/>3.3_refresh_training_status_pr.yml"]
  end

  subgraph platform["4 Platform and Maintenance"]
    w41["4.1 deploy signature worker<br/>4.1_deploy_signature_worker.yml"]
    w42["4.2 artifact quota cleanup<br/>4.2_artifact_quota_cleanup.yml"]
    w43["4.3 deploy signature service to GCP<br/>4.3_deploy_signature_service_gcp.yml"]
    w44["4.4 deploy signature service to AWS<br/>4.4_deploy_signature_service_aws.yml"]
    w45["4.5 deploy signature service to Azure<br/>4.5_deploy_signature_service_azure.yml"]
  end

  pr_open --> w11
  pr_open --> w14
  pr_open --> w15
  pr_open --> w16
  pr_open --> w17
  pr_open --> w18
  pr_review --> w12
  pr_review --> w13
  pr_closed --> w21
  pr_closed --> w22
  pr_closed --> w28
  qms_tag --> w23
  qms_tag --> w27
  qms_tag --> w31
  issue_events --> w24
  issue_events --> w26
  issue_events --> w27
  issue_events --> w32
  manual --> w21
  manual --> w26
  manual --> w28
  manual --> w31
  manual --> w32
  manual --> w33
  manual --> w41
  manual --> w42

  w21 --> signer_ui
  signer_ui --> w24
  signer_ui --> w26
  signer_ui --> w22
  signer_ui --> w27
  w26 --> w28
  w28 --> qms_tag
  w31 --> w32
  w32 --> w33
```

## 7. Automation Catalog

### 7.1 PR Controls and Approval Gates
| Workflow | Primary trigger | Purpose | Status |
|---|---|---|---|
| `1.1_auto_assign_signatory_reviewers.yml` | `pull_request` | Resolves required signatory reviewers from requested signature roles and assigns them. | Active |
| `1.2_required_reviewer_approval_gate.yml` | `pull_request`, `pull_request_review` | Publishes the `qms_approval_gate` commit status after validating that required non-author approvals exist on the current head SHA. Runs from the PR's copy of the workflow, like 1.1, 1.3, and 1.5; see the trust note in the workflow header. Not a required status check in the upstream repository. | Active |
| `1.3_auto_merge_after_signatory_approvals.yml` | `pull_request_review` | Enables auto-merge after assigned reviewer approvals are present; repository-level branch protection or rulesets are still required to hard-block manual merges. | Active |
| `1.4_qms_content_gate.yml` | `pull_request` | Validates revision-history, README navigation/index, training-matrix synchronization, ISO 9001 matrix publication/mapping, configured record-index sanity checks, and risk-record schema validation for controlled content changes. | Active |
| `1.5_pr_description_gate.yml` | `pull_request` | Validates that the PR body contains structural headers for `Summary`, `Why` (or `Context`), and `Validation` (or `Testing`). | Active |
| `1.6_release_evidence_gate.yml` | `pull_request` on release notes | Reports controlled-document signature coverage and traceability coverage for QMS release-note PRs; report mode does not block merges while historical evidence coverage is being baselined. | Report mode |
| `1.7_signature_service_checks.yml` | `pull_request` | Runs the signing-ceremony tests on every supported platform and builds the deployment artifacts, if the PR affects the signature worker. | Active |
| `1.8_workflow_script_checks.yml` | `pull_request` | Tests the shared signature evidence reader, the signature steps of the 2.x and 3.x workflows, and the Python policy scripts. | Active |

### 7.2 Signature and Publication Gates
| Workflow | Primary trigger | Purpose | Status |
|---|---|---|---|
| `2.1_pr_signature_request_gate.yml` | `pull_request` (closed, merged) | Parses PR signature requirements and posts or refreshes signer-specific links for the signature ceremony. | Active |
| `2.6_pr_signature_label_reconciliation.yml` | `issue_comment`, `workflow_dispatch` | Reconciles `signature/outstanding` / `signature/complete` on merged PRs based on the latest signature request comment and collected attestations. It also removes legacy plural label variants from PRs. | Active |
| `2.2_publish_qms_records.yml` | `pull_request` (closed, merged) | Waits for signatures, packages changed execution record artifacts under `records/`, groups risk/usability bundles where required, and publishes immutable releases. Files under `records/releases/` are excluded because they belong to the QMS baseline release flow, not the execution-record publication flow. | Active |
| `2.3_publish_qms_release.yml` | `push` on QMS release tag | Packages the approved repository state, publishes the formal QMS release bundle, closes the linked release-plan issue after successful publication, and dispatches the release-package signature request. It is serialized per release tag and treats an existing immutable release with both expected assets as already published. | Active |
| `2.4_signature_attestation_title_page.yml` | `issue_comment` | Supports signature-certificate generation for attestation packages. | Active support workflow |
| `2.7_qms_release_signature_flow.yml` | `workflow_dispatch` (by 2.3), `issue_comment` | Posts release-signature requests on the release-plan issue, binds signatures to the published immutable `QMS-*` release package, publishes the release attestation assets as a separate immutable `sig-qms-release-*` evidence release, and closes the release-plan issue after completion. | Active |
| `2.8_publish_qms_release_tag.yml` | `pull_request` (closed/labeled on QMS release notes), `workflow_dispatch` | Creates the formal `QMS-*` release tag at the merge commit only for merged PRs with `signature/complete`, an approved QMS release-notes record, a matching release-plan issue pointer, and a release-change attribution to that PR. | Active |

### 7.3 Training Lifecycle
| Workflow | Primary trigger | Purpose | Status |
|---|---|---|---|
| `3.1_release_training_diff.yml` | `push` on QMS release tag, `workflow_dispatch` | Compares required controlled-document revisions to the current training status register and opens one consolidated training issue per user. It is serialized per release tag / manual dispatch scope so duplicate tag deliveries cannot race each other into duplicate training issues. | Active |
| `3.2_training_issue_signature_flow.yml` | `issues`, `issue_comment`, `workflow_dispatch` | Manages signature collection and closure flow for consolidated training issues, including attestation-comment reconciliation and automatic closure. After successful reconciliation it calls `3.3` to refresh the generated training status register. | Active |
| `3.3_refresh_training_status_pr.yml` | `workflow_dispatch`, `workflow_call` | Exports training issue evidence, rebuilds the generated training status artifacts, opens or updates a PR when those generated files change, and maintains a visible failure notice for manual retry. This is the single workflow that owns the refresh PR. | Active |

### 7.4 Platform and Maintenance Operations
| Workflow | Primary trigger | Purpose | Status |
|---|---|---|---|
| `4.1_deploy_signature_worker.yml` | `workflow_dispatch` | Deploys the Cloudflare signature worker. Runs in the environment `signature-service`, which can limit the deploy secrets to `main`. | Active |
| `4.2_artifact_quota_cleanup.yml` | `workflow_dispatch` | Deletes old workflow artifacts to control storage quota. | Active maintenance |
| `4.3_deploy_signature_service_gcp.yml` | `workflow_dispatch` | Alternative to `4.1`: builds the signature worker image and deploys it to Cloud Run by digest, using Workload Identity Federation. | Optional |
| `4.4_deploy_signature_service_aws.yml` | `workflow_dispatch` | Alternative to `4.1`: publishes the signature worker as a new AWS Lambda version and switches the public URL to it, using OpenID Connect. | Optional |
| `4.5_deploy_signature_service_azure.yml` | `workflow_dispatch` | Alternative to `4.1`: builds the signature worker image and deploys it to Azure Container Apps by digest, using OpenID Connect. | Optional |

Jobs of the 2.x and 3.x workflows that act as the QMS GitHub App run in the environment `qms-evidence`. A repository can keep the app for signature evidence there, limited to `main`. [`services/signature-worker/README.md`](../../services/signature-worker/README.md#protect-the-repository) explains the setup, and `tools/check_signature_protection.mjs` checks it.

## 8. External Dependencies and Trust Boundaries
| Dependency | Boundary | Purpose |
|---|---|---|
| GitHub-hosted Actions runner | External platform runtime | Execute automation logic, evaluate configured gates, and publish releases. |
| Cloudflare Workers, Google Cloud Run, AWS Lambda, Azure Container Apps, or a Docker host, each with its own credential and secret store | External service | Hosts the signer-facing ceremony, validates link signatures, and posts attestation comments through the GitHub App. |
| GitHub OAuth App registration | Adopter-owned identity integration | Verifies signer GitHub identity for the signature worker. The adopter creates and controls the OAuth app registration used for its regulated QMS trust boundary. |
| GitHub App credentials | Adopter-owned secret-managed integration | Authenticates PR-comment posting, signature requests, attestations, and repository automation. The adopter creates and installs the GitHub App on the adopter-controlled repositories that need QMS automation. |
| Repository secrets and variables | Controlled configuration | Provide signing and deployment configuration. |

Signature-status labels are part of the operating model for merged PRs and signed issues:

- `signature/outstanding` means the merged PR has an active signature request and is still awaiting the required attestations.
- `signature/complete` means the latest active signature request has enough valid attestations for that PR or issue / hash / meaning combination.

Signature requests, attestations, and completion notices are PR or issue comments. All 2.x and 3.x workflows read them through `.github/scripts/signature-evidence.js`, which accepts a comment only when:

- the QMS GitHub App (`QMS_BOT_APP_ID`) posted it. If the signature service runs as a separate GitHub App, set the repository variable `QMS_SIGNATURE_APP_ID` to the ID of that app
- nobody edited the request or the attestation after posting. A changed request is always a new comment
- the attestation belongs to this repository and record, and its hash matches both the request and the current record
- the signer and role are part of the request
- the GitHub account ID matches `github_id` of the signer in `matrices/signer_registry.json`, if there is one
- the signature service signed the attestation, once the repository lists a signing key

`matrices/signature_trust.json` is optional. It lists, per repository:

- `signing_keys`: public keys of the signature service with the time they are valid, see the [service guide](../../services/signature-worker/README.md#signing-key)
- `security_log`: an issue in a private repository that gets security events, see the [service guide](../../services/signature-worker/README.md#security-log)
- `former_names`: earlier repository names
- `pinned_comments`: genuine comments that an earlier app or a person posted (comment ID to SHA-256 of the comment text)

Changes to it need the approvals for `matrices/`.

Each published `signed_attestation.json` contains the complete evidence as it was signed. `node tools/verify_signed_attestation.mjs <file>` checks it offline.

If the signature service is unavailable, signatures wait until it is back. Signature requests do not expire.

## 9. Tag Namespaces

High-volume immutable publication tags and downstream-adoptable baseline tags must remain separate.

- `QMS-*` is the formal upstream baseline namespace and the only namespace intended for downstream adoption by default.
- `QMSPREVIEW-*` is reserved for immutable candidate baselines when a stable preview is needed.
- record/signature tags such as `sig-*`, `record-*`, and `trn-*` are evidence-retention tags and are intentionally ignored by downstream upgrade tooling.

For formal `QMS-YYYY-MM-DD-RNNN` tags, the date component is the publication date recorded for the
approved baseline release, and `RNNN` is the global sequential upstream baseline release number.

This separation allows the repository to keep thousands of immutable publication tags without turning them into downstream upgrade inputs.

## 10. Platform Caveat
On private repositories using GitHub Free, GitHub does not provide branch protection or rulesets to hard-block merges. In that deployment model, DearAuditor Open QMS Baseline workflows can validate approvals and avoid enabling auto-merge, but an accidental manual merge without the intended approvals remains technically possible.
