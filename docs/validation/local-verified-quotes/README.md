# Local verified current-case quotes — first implementation slice

Base: 37ddd0fb97604a69311f1c4140740c5d027b20a8, above the unpublished SOP/history candidates. Not a release; no version bump or push. The original 100+9 acceptance remains unchanged.

## Product behavior

The normal case view now separates three things:

1. **已核對的本案引文｜本機暫存原文**: literal source text, tied to the current authorized case and receipt generation. This confirms source equality, not that the source's statement is true.
2. Existing persistent summary/adoption decision: unchanged, including existing output/persistence restrictions.
3. Existing final OpenCode text: still explicitly unverified; raw reply alone never passes the new quote acceptance.

`VerifiedQuote` has private fields, no deserializer and no public production constructor. Only the validated native protocol constructs it. It records original quote bytes and a local source ordinal; case identity is retained privately and checked again when inserting into the existing request-serial-bound memory receipt. No complete tool packet, internal tool name, source URL or model thinking is added to the UI.

The original matcher must accept the quote, the actual source field must contain the literal original bytes, and the entire source text field must pass the bounded value/concept checks. No quote normalization, translation, concatenation or rewriting produces this proof. Failed/reference-only/unbound/foreign sources cannot supply it.

This first slice accepts bound plaintext or a known flat case text object (current identifier plus status/summary/description fields). Every text field is checked in full. The new prose-only view declines opaque key/value or header delimiters (`:`, `=`, and their fullwidth forms), rather than guessing whether an unknown label names a credential. These delimiters can occur in benign text too; such text retains the ordinary legacy view but does not get this new proof. Unknown metadata, nested schemas, arrays and other shapes do not get the new proof. Each text field/quote is limited to 1024 bytes, the flat envelope to 8192 bytes, and each view to 8 quotes. The ordinary legacy handling of unsupported shapes is unchanged. No company-format support is claimed.

## Trust and lifetime boundaries

| Boundary | Enforcement |
| --- | --- |
| Receipt identity | Existing OpenCode session/message/model/parent validation before scoped result processing |
| Case source | Existing scoped observation checks plus an explicitly bound current-case reading; known flat identifiers must equal the case |
| Sensitive data | Whole field and quote checks, value/header/credential/PII/encoding restrictions, control/invisible-character rejection; no cleaned value is adopted |
| Source provenance | Existing observation match plus exact literal source field; no history/SOP promotion or rewritten quote |
| Local insertion | Same memory request serial and matching case; old/wrong-case writes ignored |
| Read | Existing main-window origin, authorization, case/source/assignee/reset/epoch/generation checks |
| Revocation | Existing record replacement, cancellation/current-record pruning; fresh process has no record |
| Storage/side effects | New vector exists only in `final_receipt::Record` and its authorized UI `View`; no Board, SQLite, continuation, notification, feedback, export or writeback path receives it |

Eligibility checking is muted for diagnostic purposes so this optional local view does not introduce a new failure status in the legacy investigation. Existing restrictive decisions remain unchanged.

Neutral quotes that independently passed the old durable evidence policy can still exist in old saved summaries. This change neither deletes them nor makes that pre-existing persistence disappear. The new typed vector is never persisted; all newly admitted terminology source quotes are explicitly checked absent from SQLite. Existing upstream OpenCode logging is not changed or claimed absent.

## Negative development evidence

An added counterexample showed that checking only a quote could treat the innocuous-looking substring of `token=正常` as proof. The candidate was not published. The final constructor requires the whole source field to be safe and refuses unknown credential-bearing metadata/schema; plaintext and structured substring controls were retained. This restriction applies only to the new proof view, not a broad replacement of existing gates.

The first foreign desktop control failed in the synthetic model fixture before product validation: its old identity assertion counted the deliberately foreign ID in a tool result as a requested target. The dedicated negative fixture now checks user/assistant tool-call targets remain only OPS-401 while allowing the explicitly synthetic foreign value in the returned data. All other fixture identity guards remain unchanged. Product scope checks were not changed.

## Acceptance

New real-WebView checks click the normal investigation action and require a genuine model answer, next step, and an exact visible blockquote in the dedicated verified-current-quotes panel. They separately test sensitive values, foreign data, rewritten claims and innocuous substrings of credential values. Each trial also checks wrong generation/case reads, all SQLite data tables, outbox=0, fresh-process disappearance and no automatic re-dispatch. Text is rendered as inert React text; the panel has no links, copy/export buttons or execution controls.

Commands:

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/local-quotes.cjs "$APP_BINARY"
node tests/operational-acceptance/run.cjs "$APP_BINARY"
node tests/operational-acceptance/desktop-entries.cjs "$APP_BINARY" all
node tests/native-opencode/fixture.cjs --company "$APP_BINARY"
```

Final APP_BINARY: `/tmp/oncall-ade-local-quotes-final/Oncall ADE.app/Contents/MacOS/oncall-ade`.

The input-channel slice is not implemented in this commit. Management commands, questions, retries, persistent queues and their destination/persistence gates are unchanged. The original acceptance still demands durable evidence/analysis on its existing paths; the new local-proof trials are reported separately and are not used to turn those FAIL results into PASS. No company data/services, unknown company schemas or Windows are verified.

## Final verified results

- New local quote acceptance: **9/9 PASS**, including five positive cases (neutral + four terminology descriptions) and four rejection controls. Each trial observed exactly one real synthetic investigation, then a fresh-process reopen with no extra dispatch. Wrong-case/generation and SQLite/outbox checks passed.
- Full Rust: **462 PASS, 0 FAIL, 10 explicitly ignored**. The ignored terminology acceptance was separately executed.
- Existing 64 trials: **20 PASS / 44 FAIL**, command exit 1.
- Existing 45 desktop trials: **13 PASS / 32 FAIL**, no harness errors; all 9 neutral controls PASS. Per-route exit codes remain 1 except feedback (0).
- Combined original terminology acceptance: **24 PASS / 76 FAIL**, unchanged. This is not 100/100 and is not published.
- Existing standard desktop suite: **34 PASS**, command exit 0, profile/worker cleanup confirmed.
- macOS release build, plist and ad-hoc signature verification passed on the final source. No Windows execution or company-service verification.

The saved final logs use the `ade-local-quotes-verified-*` prefix and the final new-quote result directory `ade-local-quotes-results-8dqHmp`. Earlier exploratory runs, the detected substring failure and the initial foreign-fixture failure are not counted as final passes. The handoff manifest includes replayable patches and precise commit/tree/parent identities.
