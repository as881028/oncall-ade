# Monitoring, comparison and persistence review (unpublished candidate)

Parent: `e8b45a09b3d97a25ef0c58ae23ed3e3e1530e1eb`. All inputs and providers in this review are synthetic. No company connection, deployment or publication.

## Persistence review

The four failures of the old `local-quotes.cjs` positive terminology cases assert that the exact current-case ordinary description is absent from SQLite. The intended typed historical-evidence feature deliberately retains those approved ordinary descriptions. Those four raw failures remain failures; they are not relabeled as passes. `persistent-evidence.cjs` separately requires visible exact current-case evidence, provenance, historical display after reopening, an empty fresh-process live receipt, and no automatic rerun. Its sensitive, foreign, rewritten and credential-substring controls retain the no-adoption/no-sensitive-persistence assertions.

The expanded review found a separate real gap: a permissive caller's case-scope predicate could miss an otherwise valid but unknown foreign ticket identifier in a plaintext or parsed JSON description. A synthetic `OTHER-999` example reproduced an incorrectly constructed current-case proof. The private proof constructor now checks all recognized ticket identifiers in the complete supported source fields against its bound current case, independently of that predicate. Historical provenance decoding applies the same restriction. The ordinary observation path also excludes that current-case source, so neither a translated quote nor an innocuous substring can fall back into durable evidence. Both constructor and full protocol fallthrough regressions were reproduced before the fix. No global case scope or reference authority was enlarged. Encoded JSON is examined after normal parsing; unknown schemas remain ineligible for this proof.

Additional controls cover short and ambiguous credential values, assignments, authorization headers, encoded values, email, credential URL syntax, unknown metadata, reference/unavailable sources and a forged serialized live proof. `Turn.proofs` cannot be deserialized into a runtime capability. Export/feedback policy, actual-value checks and destination policy were not changed. Storage assertions inspect ADE workspace, investigations, cases, history, audit and outbox tables. They do not claim to erase or change OpenCode's existing session/log storage; synthetic fixture scaffolding also necessarily contains its test markers.

## Delivered product paths

| Path | Boundary and behavior |
| --- | --- |
| Explicit normal comparison | A nonserializable input binds exactly two currently authorized cases and their source fingerprints. Related-case expansion, changed assignment/source, unknown extra ticket IDs, stale chat/reset, unsafe input or source values fail closed. Only the original question is carried transiently to the same configured model; sources and context retain their checks. Durable state gets an explicit fixed receipt. |
| Current single Kuma alert | A bounded operational monitor label is accepted only as a component of an exact typed observation: active monitor ID, current case/generation, fresh sample, known status and unchanged generated context. Only that exact validated snapshot can preserve a matching original quote. Arbitrary sources and references cannot construct it. Ordinary labels remain local persisted monitor/evidence data where the existing monitor path already stores them. |
| Existing current-case evidence | Exact literal provenance is retained, with the additional unknown-foreign-ID guard above. A substring from a credential-bearing or unknown-field source never gains this capability. |

The monitor extension covers the observed single-alert Kuma path. Unified multi-source alerts, unknown vendor formats and labels that look like other ticket identifiers are not granted the new capability. Normal previously accepted strict inputs retain their existing path.

## Legacy input remains a product gap

The newly added real personal-mode journey suite exercises the old OpenCode pane, case follow-up, scoped retry and general retry. Neutral controls and actual model/evidence assertions distinguish a usable fixture from input rejection. The old pane's four ordinary terminology cases remain blocked. The generic `native_route` draft-transfer compatibility entry also retains its old strict contract and has not received a new terminology allowance. Edited retries of a multi-case comparison are not covered by the new transient comparison input contract; the existing retry rules remain unchanged.

A tentative old-pane change was removed after real SQLite assertions caught stored original questions. `Board` skips its `investigations` member, but `storage::write` separately serializes `Book` into the `investigations` table. A Board-only serialization test is insufficient. A further negative with an unknown ticket prefix demonstrated why existing personal scope recognition is not a sufficient new boundary. Neither tentative behavior is part of this candidate. The final regression explicitly documents the durable Book and preserves old-pane rejection.

The minimum next design is a distinct transient input keyed to case, revision, source and generation; fixed durable receipts in both Record and Turn; authorized UI-only projection; explicit clearing/reopening semantics; and independent recognition of foreign identifiers before dispatch. It must be tested against all SQLite tables, not merely the Board serializer. Existing saved questions must not be silently removed. This candidate does not implement that contract or claim the legacy path is fixed.

## Unchanged diagnostic baseline

The 36 admission probes are unchanged. They call legacy/compatibility APIs or use a fixture without an approved native model route. They never execute a model response and contain no full-analysis PASS branch. This limits what their admission result proves; it does not erase the reachable old-pane failure. `JOURNEY_COUNTERPARTS.json` maps every probe/term pair to actual UI coverage. All raw diagnostic results remain separately reported.

The original 100-case matrix and nine neutral controls retain their original assertions. Independent evidence-expansion tests additionally open the comparison/monitor proof UI and require the actual source text to be visible. Comparison reopens with no transient input or new model call.

## Commands

Use the isolated packaged App executable as APP, with repository Node and Cargo on PATH.

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/run.cjs "$APP"
node tests/operational-acceptance/desktop-entries.cjs "$APP"
node tests/operational-acceptance/personal-journeys.cjs "$APP"
node tests/operational-acceptance/personal-journeys.cjs "$APP" legacy-negative
node tests/operational-acceptance/journey-boundaries.cjs "$APP"
ADE_JOURNEY_EVIDENCE=1 ADE_LOCAL_QUESTION_ACCEPTANCE=1 node tests/operational-acceptance/desktop-entries.cjs "$APP" comparison
ADE_JOURNEY_EVIDENCE=1 node tests/operational-acceptance/desktop-entries.cjs "$APP" monitor
node tests/operational-acceptance/persistent-evidence.cjs "$APP"
node tests/operational-acceptance/local-quotes.cjs "$APP"
node tests/operational-acceptance/local-input.cjs "$APP" all
node tests/operational-acceptance/local-negative.cjs "$APP"
ADE_FOREIGN_REPEATS=3 node tests/native-opencode/fixture.cjs --company "$APP"
```

The prior child-cleanup failure is retained for review. Each fixture creates a unique real temporary home and worker PID file and checks profile integrity and worker termination; cleanup assertions/timeouts were not weakened. Standalone reruns are recorded separately. A passing rerun does not establish the root cause of the earlier flake.

Release is held: a real legacy user journey remains blocked and the original matrix is not fully green. The completed scope must not be described as global terminology removal. Windows, company data, unknown schemas and production model behavior remain unverified.

## Final candidate acceptance

| Suite | Raw result |
| --- | --- |
| Unchanged 100 terminology cases | 64 PASS / 36 FAIL |
| Original neutral desktop controls | 9 PASS |
| Complete normal desktop entry suite (includes those controls) | 45 PASS |
| New personal-mode counterparts | 16 PASS / 4 FAIL (old pane terminology) |
| Comparison and monitoring visible-source checks | 5 PASS each; comparison also reopens without redispatch |
| Persistence/provenance contract | 9 PASS |
| Old no-original-persistence contract | 5 PASS / 4 FAIL; retained as a separate result |
| New monitor/comparison rejection controls | 5 PASS; value fragments absent from model payload/ADE storage |
| Old-pane rejection controls | 5 PASS; no model dispatch or ADE storage of test values |
| Existing rejected-input controls | 5 PASS |
| Existing scoped follow-up/retry and restart | 10 PASS |
| Rust default suite | 480 PASS / 0 FAIL / 10 ignored |

The explicit ignored acceptance suite is run separately above; a green default Rust suite does not hide its red diagnostic baseline. The signed macOS release build and strict signature verification passed. Complete standalone desktop cleanup runs are recorded in the handoff manifest and accompanying logs.

Two final standalone full desktop runs each passed 38 checks, including unchanged worker cleanup and profile integrity. No concurrent GUI fixture ran during these two serial runs. The earlier cleanup flake was not reproduced; its root cause remains unconfirmed.
