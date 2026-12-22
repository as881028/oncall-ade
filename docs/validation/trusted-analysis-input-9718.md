# Trusted analysis input: maintenance descriptions

Continues isolated commit `4911b5edda64991c132214123990d9fa066514f0`, based on `690a1d80499c4523fee9518810961c969835cd82`. Worktree `/tmp/oncall-ade-parallel-ingress-9718`, target `/tmp/oncall-ade-parallel-ingress-9718-target`. No deployment, push, company records, or external messages.

## Behavior and ownership

The nine formerly rejected descriptions now pass the explicit analysis input contract: `token 更新失敗.`, `狀態：token 更新失敗`, `password reset failed`, `password 已過期`, `API keys 輪替`, `API  key 輪替`, `secrets 已過期`, `token rotation failed`, and `please explain token rotation`.

`model/analysis_input.rs` is a new private validator underneath `local_analysis::Text`. It recognizes a credential concept only when its complete clause has a maintenance/status predicate, or an explicit explanatory request has an operation noun. A small diagnostic-label grammar permits labels at the start of clauses. Unknown continuations, assignments, headers and ambiguous bare values fail. Recognition operates on a private NFKC detector copy. It replaces only recognized concept spans in that detector; all other bytes, punctuation and labels remain subject to the existing privacy scan. The original question is retained verbatim in the existing volatile typed capability.

`Text::parse` calls this validator instead of the shared history-summary recognizer. This changes no source normalizer, output/quote proof code, scope resolution, authorization, destination, storage schema, queue, or command router. The existing case/source/generation/company/reset checks still bind the capability. Tests explicitly verify new input phrases remain rejected by unchanged generic, history and SOP source contracts.

No new route or permission is introduced. The existing route inventory remains in the heading-spacing report. Legacy routes are retained because current UI features use them.

Precise shared-file edits are test-only: `testProductionGaps.ts` selects trusted fixture cases and checks the original visible question; `production-gaps.cjs` enumerates those cases; `company.cjs` supplies a deterministic synthetic answer; `desk.cjs` and `fixture.cjs` supply/verify an independent SOP reference marker; `entry-host.cjs` checks persistence for trusted index zero as well. The cases themselves live in `analysisInputCases.json`. Other source/output owners need no production-code merge changes.

## Verification

- Full native suite on the final validator: **490 passed, 0 failed, 10 existing ignored**.
- Targeted `model::local_`: **15 passed**, including 24 asserted formerly diagnostic descriptions, unchanged source contracts, existing stale-source/scope/destination tests, 17 context positives, and 33 value/credential/encoding/tail controls.
- Frontend TypeScript/build, native offline build, and `git diff --check` passed.
- The new test cases include new English renewal/configuration language, Chinese password-reset language, plural terms, case variants, spacing, labels and punctuation. Values include synthetic assignments, bearer header, ambiguous phrases, GitLab/JWT/GitHub/API credential patterns, encoded content, personal-data markers, malformed labels and a foreign case ID.
- Synthetic desktop fixtures use unique temporary homes and allocated loopback ports. Positive comparisons require actual model calls, literal original input, visible useful analysis and both authorized sources. SOP requires an actual model call and a reference-tool observation; its synthetic reference is deliberately independent of the input wording so source adoption is not relaxed to make an ingress test pass. Both inspect SQLite and require an empty outbox and successful worker cleanup.

The first SOP run failed a fixture assertion that expected the reference tool to echo the input phrase. The fixture was corrected to assert its independent reference marker; this was a harness correction, not a production policy change. The initial comparison/SOP matrices passed before final detector byte-preservation tightening; the final matrices were rerun afterward.

## Final WebView results

| Route / matrix | Result | Observed tested turns | Evidence directory |
| --- | --- | --- | --- |
| Comparison, all 12 positives | 12/12 PASS | 1 per case | `/tmp/ade-production-gaps-WenYDU` |
| SOP, all 12 positives | 12/12 PASS | 1 per case, reference observed | `/tmp/ade-production-gaps-yBOtSM` |
| Comparison, all 10 negatives | 10/10 PASS | 0 per case | `/tmp/ade-production-gaps-WiIEYm` |
| Edited comparison retry, password reset | PASS | 1 after the synthetic failed seed | `/tmp/ade-production-gaps-p09rlx` |
| Edited comparison retry, ambiguous password value | PASS | 0 after the synthetic failed seed | `/tmp/ade-production-gaps-xM7Ua5` |

All 36 final UI scenarios passed. Positive questions matched the original exported UI message and model input. Every matrix completed persistence/outbox and worker-cleanup assertions. The negative retry has one prior seed model turn; the rejected edited input caused no additional dispatch.

## Reproduce

Set `CARGO_TARGET_DIR=/tmp/oncall-ade-parallel-ingress-9718-target`, then:

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade comparison trusted
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade sop trusted
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade comparison trusted-negative
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade comparison retry-trusted 2
node tests/operational-acceptance/production-gaps.cjs /tmp/oncall-ade-parallel-ingress-9718-target/debug/oncall-ade comparison retry-trusted-negative 0
```

## Limits

This is bounded maintenance-language recognition, not unrestricted natural-language interpretation. Unrecognized/ambiguous wording still fails. The generic durable command path and untrusted source paths intentionally retain their existing contracts. Company authorization, real external models/services, and every possible personal-native/case-followup UI variation were not exercised. The synthetic fixtures verify current comparison, SOP and edited-retry composer routes; native regression tests cover the shared typed capability and other callers.
