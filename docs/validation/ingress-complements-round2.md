# Round-two trusted analysis input complements

Base candidate: `71aefa6756f9c07f4d498cc5cb3f72eefe39996b`. New detached worktree `/tmp/oncall-ade-parallel-ingress-round2`; unique build target `/tmp/oncall-ade-parallel-ingress-round2-target`. Previous worktree intact. Synthetic homes and loopback ports are allocated independently by each existing fixture invocation. No deployment or push.

## Cause and change

The input validator required exactly one Chinese operation followed by a short status. It could recognize `自動更新失敗`, but not an operation compound (`掛載更新`), operation nominal (`輪替作業`, `到期通知`), or a complement (`需要核對`, `未生效`, `未觸發`). This explains the four predispatch failures across follow-up, retry, general, SOP and comparison entry points.

Only `model/analysis_input.rs` production code changes. Its Chinese clause grammar now recognizes a bounded sequence of one to three operations, an optional work-product noun, and a required-check or observed-outcome complement. These are reusable grammatical components, not product-name or full-sentence exceptions. Six novel combinations exercise different operations, nouns, complements and labels independently of the original five terms.

The whole clause must still match. Unknown trailing values, assignments, headers, encoded contents and credential-family tails remain rejected. Original input is retained verbatim; the existing full detector copy, case/source checks, authorization, destination, persistence and egress contracts are unchanged. No output or source module was edited.

## Verification and scope

- New regression fails before the fix on `database password 輪替作業需要核對` and passes afterward.
- Targeted typed-input suite: **16 passed, 0 failed**.
- Full native suite: **503 passed, 0 failed, 10 existing ignored**.
- Frontend TypeScript/build, native offline build, and `git diff --check` passed.
- The original `independent-terminology.cjs` 48-case matrix and its fixture/UI/scoring definitions are unmodified. Its final answer-adoption scores must not be interpreted as input-dispatch scores.
- A separate `ingress-complements.cjs` observer uses the existing real WebView fixtures for six novel descriptions and twelve value/assignment negatives. It reports ingress and adoption independently. Its negatives use the existing negative SOP/comparison contract, including zero model dispatch, persistence/outbox checks and worker cleanup.

## Original matrix results

**Final adoption remains 8 PASS / 40 FAIL** across all 48 unmodified cases. This ingress change does not resolve those output/source adoption failures. Evidence: `/tmp/ade-integration-terms-bnLxkJ/results.json`.

| Input route | Previously blocked descriptions dispatched | Tested model turns per input | Final adoption for those four |
| --- | --- | --- | --- |
| follow | 4/4 | 1 | 0 PASS / 4 FAIL |
| retry | 4/4 | 1 | 0 PASS / 4 FAIL |
| general | 4/4 | 1 | 0 PASS / 4 FAIL |
| sop | 4/4 | 1 | 0 PASS / 4 FAIL |
| comparison | 4/4 | 1 | 0 PASS / 4 FAIL |

All **20/20** originally blocked inputs now dispatch. The five OAuth inputs across these routes also dispatch (one tested turn each). Follow-up/retry fixture seed turns are excluded by `testedTurnsObserved`. The remaining manual/monitor/feedback results are observations only; their production paths were not modified.

The supplemental first run had 6/6 novel dispatches and 11/12 desktop negative successes; its JWT row hit a fixture-only persistence assertion because the independent scenario configuration itself contained the synthetic JWT. The supplemental wrapper now uses the existing fixed JWT-negative scenario for that control. The operation-prefixed JWT remains a native negative regression. No persistence assertion or original fixture was weakened.

## Supplemental final results

Evidence: `/tmp/ade-ingress-complements-ygRoRt/results.json`.

- **6/6 novel descriptions dispatched**, each with exactly one tested model turn. Route distribution: follow-up 1/1, retry 1/1, general 2/2, SOP 1/1, comparison 1/1. Final adoption for these novel cases remains 0 PASS / 6 FAIL.
- **12/12 actual/ambiguous value controls rejected**, with zero tested model turns: SOP 6/6 and comparison 6/6. Existing persistence/outbox and fixture-cleanup assertions passed, including the fixed JWT control.
- Thus all 18 supplemental ingress observations pass; this does not alter the original matrix's 8 PASS / 40 FAIL end-to-end score.

## Reproduce

```sh
export CARGO_TARGET_DIR=/tmp/oncall-ade-parallel-ingress-round2-target
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/independent-terminology.cjs /tmp/oncall-ade-parallel-ingress-round2-target/debug/oncall-ade
node tests/operational-acceptance/ingress-complements.cjs /tmp/oncall-ade-parallel-ingress-round2-target/debug/oncall-ade
```

The original matrix may exit nonzero for remaining final-adoption failures even when its `testedTurnsObserved` confirms successful input dispatch. The supplemental observer must not be substituted for that original end-to-end score.

## Limits

Recognition is still bounded grammar, not a claim that every possible natural-language description is understood. This change targets the maintenance-operation/complement class in trusted analysis input. Source adoption and output presentation remain separate workstreams; no permission is broadened and no unknown value is accepted because it is internal. No company data or real external model/service was used.
