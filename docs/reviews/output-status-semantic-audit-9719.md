# output_status semantic audit (no production change)

Parent: 68ceecddfcf6d6dc51e5c42bbadd99cfeaaa3e7f.
Worktree: /tmp/oncall-ade-p002-diagnostics-9719.

Decision: retain diagnostics only. The four synthetic descriptions are ordinary
operational wording, but OUTPUT_STATUS is an adoption guard inside shared
answer_text, not an isolated status-field validator. A grammar-only edit cannot
currently be represented as a proven display-only change. No sensitive_scan,
source binding, authorization, storage, export, egress, writeback or reply
acceptance changes were made. No previously denied rewrite was retried.

## Exact lexical root cause

In privacy/answer.rs, OUTPUT_STATUS accepts one operation and one short optional
complement, with a limited prefix list and a sentence/quote boundary. It misses:
- OAuth access token 自動更新失敗: 自動 is not an accepted prefix.
- Authorization header 設定需要檢查: 需要檢查 is not a post-operation complement.
- Kubernetes Secret 掛載更新未生效: 掛載 is absent, compound operations and 未生效
  do not fit the single-operation/short-complement grammar.
- API key 到期通知未觸發: the event noun 通知 and negative event complement 未觸發
  do not fit the grammar.

The test-only audit shows each passes existing operational_prose, and its
translated copy passes the final check_text, while answer_text still rejects.
Thus these synthetic failures are localized to OUTPUT_STATUS, not evidence of
a credential value, PII or scope violation in those exact literals. This does
not establish that arbitrary strings following the same words are safe.

The password example is deliberately unchanged: it is not in TERM, its prose
copy is unchanged, and check_text still rejects it via sensitive_scan.

## Why a direct regex edit is not isolated

native/protocol/observations.rs::source_contains adds answer_text(source)'s
translated copy to possible source matches when it succeeds. New passing
grammar therefore also changes that source-match relation. The executable
audit verifies that all four original sources currently do not match their
translated copies through source_contains, whereas the translated copies
match themselves. This is a concrete dependency, not a claim of an exploit.

Other callers include protocol evidence handling (answer_text(quote)), the
conclusion/next/gaps safe closure, and verified_quote helpers. The normal safe
closure returns an accepted translated answer before trying exact-proof,
reference or transient fallbacks. These existing callers are not modified.

Separately, answer_text returns translated terms, not exact original wording.
Passing this lexical guard would not by itself prove original narrative display,
correct unverified status, current SOP source binding, comparison per-case
generation validity or successful primary-route adoption. A regex unit test
must not be counted as any of those outcomes.

## Minimum reviewable proposal (not implemented)

The smallest lexical proposal is one private complete-operation predicate used
only in OUTPUT_STATUS: bounded prefix + operation + optional operation/event
noun + explicit completion/negative/need-check complement + complete boundary.
It must retain existing assignment/prose checks, the final full check_text and
all unknown/opaque-value negatives. No literal five-phrase allowlist, no copied
diagnostic classifier, no password change and no new source/reply capability.

Before implementing that proposal, reviewers must explicitly resolve its
existing source_contains and quote-adoption effects: either demonstrate the
new source-match relations are already permitted by current exact-source
contracts, or keep them unchanged. If doing so needs a new SOP/comparison
acceptance path, source-binding mechanism, delivery contract or the rejected
rewrite, this proposal must stop. This audit does not authorize such work.

Required validation for any subsequently approved behavioral patch:
1. Independent novel Chinese/English operation wording plus ambiguous assignment,
   value, PII, encoded, mixed-tail, identifier-boundary and scope negatives.
2. Exact-source matching, reference isolation, stale/revoked case authorization,
   request/session binding, persistence/export/writeback remain independently
   tested; status recognition supplies no authorization or proof.
3. Unmodified original 48-case matrix, per-row model/tested turn counts and exact
   visible/adopted narrative results; retain FAIL for translated-only wording,
   missing evidence/reference status or merely successful model dispatch.

## Executed checks and limitations

Command:
  CARGO_TARGET_DIR=/tmp/oncall-ade-p002-diagnostics-9719-target cargo test
  --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
  output_status_audit

Two test-only tests pass, covering four rejected full phrases, four existing
short-status controls, the unchanged password negative, nine credential/
ambiguous/PII/encoded negatives, and four source-match dependency probes.

No production edit, so the conditional full-48 rerun was not performed; original
matrix and all pass criteria are untouched. New model calls this audit: zero.
No new UI display/adoption success is claimed. Last actual ten-route run at
68ceecd: one model turn and one tested turn per case; originalQuestion and
noPromotion true for all; narrativeVisible false and original adoption FAIL
for all ten. Eight output_status and two sensitive_scan. Those observations
are previous-run evidence, not rerun results.

No company data, network send, push, deployment or release-worktree change.
No operation was denied by automatic review in this audit.
