# Typed current-case evidence candidate (unpublished)

Base: `8cfffd7e22de9dbdf2a3acf6a9edef22de1f7779`. Public release remains v2.97.16. Synthetic data only.

## Delivered slice

The native protocol carries a non-deserializable exact-quote proof into the normal analysis evidence path. Only the already-bound current case, successful non-reference tool output, whole-source safe schema, exact literal quote and existing source matching can construct it. Ordinary operational descriptions are retained byte-for-byte; no sanitization manufactures evidence. The normal saved turn can retain a bounded historical provenance record (case, generation, observation time, source order and SHA-256 source fingerprint). Deserialization never recreates the live proof. Existing reference, permissions, session, generation, destination, feedback and export checks remain unchanged.

This intentionally differs from the earlier auxiliary contract that original operational quotes never persist: approved ordinary descriptions now use the normal local evidence record. Actual or ambiguous credential values still fail the proof constructor. No raw source payload or ephemeral receipt is newly saved. Historical metadata does not authorize a new case or continuation. UI reopening shows normal historical evidence; the fresh-process live receipt is empty and no model call occurs.

## Acceptance accounting

The original 100 terminology cases and nine neutral controls retain their assertions. The native test module has one mechanical empty `proofs` field in an unrelated fixture; the acceptance function was not changed. The independent persistent-evidence runner supplements rather than replaces the old local-quotes runner. Its positive cases require actual visible exact evidence and matching durable provenance; negative cases require no sensitive sentinel persistence, no outbox rows and no newly accepted foreign/rewritten/sub-string proof.

Raw results are recorded in the handoff manifest. The old local-quotes runner reports 5 PASS / 4 FAIL: its four terminology positives still demand absence of original evidence from storage, conflicting with this requested typed historical-evidence feature. These FAILs remain FAILs. They do not justify discarding other acceptance failures.

## Remaining production failures

* Monitoring: `kuma::parse` replaces terminology-bearing monitor names before dispatch; allowing a label alone would then encounter full source/context validation in `analysis_prompt_with_text`. The source is persisted and later forwarded, so the local-input exception (which requires empty sources) is not an adequate boundary. A dedicated typed monitoring snapshot must bind monitor ID, observation freshness, numeric status, permitted label schema and the exact prompt/evidence projection. This candidate does not change that ingress.
* Comparison: `submit_analysis` permits only zero or one scoped case for the new transient channel. A multi-case type must validate each current authorization/source fingerprint and bind the exact requested set. Existing `incident_sources` can expand related members, so simply accepting more IDs would not establish that boundary. No new multi-case permission is added here.
* Legacy personal manual input and retry compatibility remain reachable and unresolved. See `LEGACY_PROBE_CLASSIFICATION.json` for all 36 probe/term pairs. None contains a full-answer assertion or a PASS branch. Normal desktop manual, follow-up, general, SOP and company retry supply separate actual model/evidence coverage; personal retry and the old personal OpenCode pane still need equivalent real UI coverage. No claim that these diagnostic defects explain all remaining failures.

## Reproduction

Use the packaged App executable as APP, with the repository Node and Cargo on PATH.

```
node tests/operational-acceptance/run.cjs "$APP"
node tests/operational-acceptance/desktop-entries.cjs "$APP" all
node tests/operational-acceptance/persistent-evidence.cjs "$APP"
node tests/operational-acceptance/local-quotes.cjs "$APP"
node tests/operational-acceptance/local-negative.cjs "$APP"
node tests/operational-acceptance/local-input.cjs "$APP" all
ADE_FOREIGN_REPEATS=3 node tests/native-opencode/fixture.cjs --company "$APP"
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
```

No company payloads, Windows runtime, unknown provider schemas or live production model were tested. Desktop generation uses the synthetic OpenCode/MCP fixture and actual packaged macOS WebView entry points. This candidate is not release-ready and must not be pushed to main.
