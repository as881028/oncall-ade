# P002 diagnostic-only review

Base: ddd1a384ce291a2dcb2b980b0402fc3e74be2792 (v2.97.19).
Parent reports published main ed17faf739a8b2ba524dd673422dd3e5b4235d35
has the same tree 2583b5896d2f4c06efede3e7b81c303b0ed01b43.
This work does not fetch, alter the release worktree, publish, or change versions.

## Scope and invariants

Only already-rejected P002 calls gain an optional fixed-enum privacy_detail.
The original predicates, returned errors, normalization, evidence rules, storage,
egress and authorization are unchanged. No classification decides admission.
No rejected string, substring, hash, length, identifier or value is added to
the diagnostic store. Existing opt-in, ephemeral storage, caps and mute apply.

Cause is a bounded, heuristic explanation: maintenance_wording_candidate,
credential_pattern, credential_assignment, ambiguous_credential_context,
personal_data_pattern, encoded_content, or restricted_or_unknown.
A maintenance candidate is NOT a safety verdict or a proven false positive.
Patterns do not authenticate actual credentials or identify actual people.
Encoded text is recognized without decoding. Mixed obvious value/PII/encoding
signals take precedence over maintenance wording. Uninstrumented P002 sites
explicitly retain restricted_or_unknown/unclassified.

Origin identifies the rejecting branch: output_status, sensitive_scan,
credential_family, reference_prose, or unclassified. Reference origin describes
a validator, not source provenance or case evidence. Existing P001/P003 and
other rule IDs remain independent; this does not replace their diagnostics.

Production hunks are restricted to diagnostics.rs and already-reject branches
in privacy.rs and privacy/answer.rs; the classifier is a new private module.
No source normalizer, proof/adoption, dispatch or rendering acceptance changed.
The UI test merely projects the new enum in its synthetic result.

## Synthetic verification

The fixed 32-input x four-validator baseline was collected before diagnostic
edits. diagnostic_parity asserts all 128 decisions unchanged, including with
recording enabled. New tests cover five original descriptions, novel Chinese/
English wording, credential assignments, opaque credential patterns, ambiguous
values, personal-data patterns, encoding, mixed tails, bounds, enum-only
serialization, reference origin and muted logging.

Native regression: 523 passed, zero failed, ten ignored. Ignored tests are not
claimed verified. Frontend TypeScript/build passed. The final parity assertion
with recording enabled is run separately after its test-only extension.

The existing ten-route runner and original 48-case matrix/pass criteria are
unchanged. Run the existing SOP/comparison runner once against the isolated
binary, then independently inspect its results:
  node tests/operational-acceptance/p002-diagnostics.cjs RESULTS_JSON

Expected and observed attribution for each route:
- OAuth access token 自動更新失敗: output_status
- database password 輪替作業需要核對: sensitive_scan
- Authorization header 設定需要檢查: output_status
- Kubernetes Secret 掛載更新未生效: output_status
- API key 到期通知未觸發: output_status

All are maintenance_wording_candidate at output.conclusion. These are diagnostic
coverage checks, not adoption successes. Each real route has one model turn;
SOP observes its manual reference. All ten retain originalQuestion/noPromotion;
all ten still fail the original primary-unverified-note presentation contract.
The 48 matrix was not rerun or rescored. No company data used.

## Read-only follow-up contract review (not implemented)

Do not reuse this diagnostic classifier as an allowlist or acceptance proof.
Any later behavioral proposal needs separate review; this report is not
permission to retry the previously denied six-file boundary rewrite.

1. Content distinction: independently establish that the entire candidate
   narrative is ordinary operational prose with no actual/ambiguous values,
   PII, encoded payload, unknown assignments or scope escape. Unknown remains
   rejected. No credential removal/rewriting followed by automatic acceptance.
   Tests must include novel wording and mixed dangerous tails, not just the
   five phrases. Candidate diagnostics alone cannot establish this contract.

2. SOP source binding: local_question::Input currently stores text, company and
   reset, with current chat ID checked by for_job, zero cases/sources, model
   mode, workspace and scope guards. It stores no manual document content
   version or configured reference-role binding. Protocol reference handling
   binds tool envelopes to the request and isolates manual text from case
   evidence (manual_is_never_proof_even_without_ticket_ids,
   reference_roles_are_exact_and_only_relax_single_ticket_outputs).
   These existing checks pass, but do NOT prove a future local note is bound
   to a current manual version at display time. Required future acceptance
   tests must mutate manual source/config/version between capture, reply and
   display; stale/unknown binding must invalidate the reference claim.
   A reference label must never certify current-case truth.

3. Comparison authorization: local_comparison::visible rechecks each of the
   exact two IDs for availability, alert state, source freshness and exact
   native source fingerprint. for_job checks chat ID, topics, readings, question,
   empty scope/ticket, and source set. Existing
   comparison_is_exact_scoped_volatile_and_stale_safe covers source, assignee,
   closed, reset, company, scope, wrong topics and unknown sources.
   only_authorized_readings_and_live_tool_observations_can_support_a_comparison
   verifies readings/evidence selection. These passed in native regression.
   Any future reply must still bind both cases independently through display;
   losing either authorization must invalidate the whole comparison.

4. Session generation: comparison Input does not capture per-case session
   generations. analysis::active has explicit generation equality for
   Target::Case, while Target::Chat uses chat_id, claimed, nonstale progress and
   current scope. Request protocol session/message binding does not establish
   each comparison case's current generation. Future tests must separately
   change each case generation, chat generation, reset and request session/
   message between dispatch/reply/display; foreign or stale outputs cannot
   supply a local note or evidence. This proposed lifetime guarantee remains
   unverified/unimplemented, not a claim of an existing exploit.

5. Presentation and lifecycle: if a later reviewed contract permits a local
   note, label it unverified analysis, separately label manual references,
   and leave case-evidence promotion dependent on live exact-source proof.
   No auto-send, persistence of raw/ambiguous values, cross-case carry-over or
   replay. Reload, reset, source change and authorization loss need independent
   negative tests. The current ten failures show this acceptance path does not
   exist; this patch intentionally does not add it.

Reviewable next step: approve or revise the above invariants and state-mutation
test expectations first. Only then assess a separate implementation proposal;
no part of the rejected rewrite is implemented here.
