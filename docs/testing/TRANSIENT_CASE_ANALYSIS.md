# Same-case transient analysis candidate (unpublished)

Parent: `643c1472293ae3ddddf2d96a32c9160603e48c25`. No version bump or publication.

## Independent boundary

The explicit case-followup action and an existing case-scoped retry may create a private, non-serializable input type. The entire input must pass the existing bounded operational-prose/value predicate, plus a 1024-byte/900-character limit and rejection of assignments, header separators, controls and invisible characters. No text is cleaned or substituted in the model prompt. Ordinary shared management input, unscoped questions/retries, notifications, exports and output checks remain unchanged.

The typed input is bound to the existing authorized case, source fingerprint, request ID, generation, company mode and reset epoch. The native ticket worker rechecks the binding and uses the existing model destination, readonly instructions, tools and session rules. An invalid typed binding fails closed. Only a fixed, explicitly labeled submission receipt enters the old durable question fields. The original input is projected into an exported UI copy with a local-memory label; the live/persisted Board is not mutated by that projection. At most eight inputs are retained in memory. Existing saved questions remain intact.

This is not a global relaxation or an alternative path for ambiguous values. The new typed channel rejects the synthetic `credential=正常` assignment. The existing strict shared entry already accepts that particular synthetic string; this candidate neither fixes nor masks that separate gap. No assurance of complete credential recognition is made.

## Verification

- Full Rust: 465 passed, 0 failed, 10 ignored (the existing explicit red acceptance tests remain separate).
- Three new Rust tests cover four concepts, original generic rejection, same-case retry/single-use, serialization exclusion, exported-copy display, source/case/generation/mode/reset/assignee changes, and synthetic value/encoding/privacy controls.
- Explicit desktop followup: 5/5 including neutral control and four operational phrases. Actual same-session model generation, analysis and next step are required. SQLite is checked for absence of the input phrase and transient field; outbox remains empty.
- Explicit desktop retry: 5/5 including neutral control and four operational phrases. Its flow is initial investigation, deliberate failed same-case question, then edited retry. Three observed model calls include two setup calls; only the last is the acceptance answer.
- Previous exact local quote view: 9/9 desktop checks, including restart and negative controls.
- Final standard desktop rerun: 34 PASS, including sensitive/foreign cases, failed references and no-writeback/restart checks. One earlier foreign-status assertion failure is retained as a non-reproduced failure, not erased.
- macOS release App built, plist validated and codesign verification passed. Windows/company services remain unverified.

Replay commands (Node and Cargo must be on PATH):

```sh
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --offline --locked
node tests/operational-acceptance/local-input.cjs APP_BINARY follow
node tests/operational-acceptance/local-input.cjs APP_BINARY retry
node tests/operational-acceptance/run.cjs APP_BINARY
node tests/operational-acceptance/desktop-entries.cjs APP_BINARY all
node tests/native-opencode/fixture.cjs --company APP_BINARY
```

## Original acceptance remains red

Original assertion files and PASS requirements are unchanged. Original 64: 20 PASS / 44 FAIL. Original desktop 45: 13 PASS / 32 FAIL, including all nine neutral controls. Combined operational terminology: **24/100 PASS, 76/100 FAIL**. The independent tests above are not substituted into that matrix.

The old native scoped fixtures do not enable the approved native runtime; the typed path intentionally refuses them. The original desktop followup actually uses the unscoped composer, not the explicit case action; that shared input remains strict. General/unscoped retry requires a separate trusted analysis action and lifecycle before it can use this contract. Do not infer authorization from wording or route management commands through the new type.

Sixteen current/monitor evidence scenarios still fail because the original assertions require accepted durable Turn evidence. The previous memory-only exact quote view does not change those assertions or the durable reply/value checks. Matching an original quote before prose conversion is different from authorizing its persistence. The remaining admission failures are manual custom question (4), followup (8), retry (20), general (8), SOP question (8), comparison (8) and personal (4): 60 admission plus 16 evidence failures.

## Test limitations and retained failures

The first scoped-retry UI probe timed out before submission: it did not wait for React to display the selected case scope. The independent fixture now waits for the actual `questionScope` binding, without changing product behavior or original assertions. Those failed logs are retained. A repeated standard desktop run also failed the existing foreign-result status assertion once; the handoff retains that run and subsequent unchanged rerun, rather than suppressing the failure.

No company data, new endpoint, writeback, notification, deployment or push was used. This candidate is not releasable while the original matrix is red. Local-input fresh-process UI reopening has not received a dedicated new test; serialization exclusion is tested, and the existing startup interruption and quote restart checks remain in place.
