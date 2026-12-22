# Existing reference regression review

Baseline: `4388b822b4f79a6fc44ee36a4789850f2c50a380`. No new source access, SOP/comparison acceptance, credential exception, persistence, destination or permission change is included.

## Findings and reviewed repair

**Genuine UI regression.** `ticketIssueMessage` joined a blocked case to its host-issued chat message only when `m.retry` existed. A valid local-only reply intentionally has no retry action. The case therefore rendered a second pending row via the ordinary formatter, while the actual leased message existed as a separate inert row. Real desktop diagnostics showed `card:true`, `note:false`, `noteCount:1`, `linkedAtReceipt:true`, `linkedNow:true`, `sameIssue:true`, `primaryContainsAnswer:true`, `sameMessage:false`. This was neither a credential rejection nor an expired lease.

The narrow fix reuses only the exact host issue message number and same-case sender binding. A non-retry row additionally requires the existing host volatile marker or the **exact fixed receipt**, exact issue/message text equality, the host local-note title, no evidence and no advice. This changes the displayed row identity only. It does not create a source, proof, model request, authority, draft or persistence route. The existing inert renderer now applies to the case as well as the chat. Wrong case, missing lease marker, altered text, wrong message number, evidence and advice fail the new join tests. Prefix matching cannot admit a saved narrative after restart.

**Obsolete expectations.** The old automatic fixture recognized only `AI 初版回覆｜尚未驗證` and expected the reference model narrative in SQLite and again after restart. That contradicts the approved receipt-only retention contract. It also expected Markdown interpretation for history narratives, whereas the approved local-note view is inert text. These expectations were not restored in product code.

**Collateral unverified SOP checks.** The old `company.cjs` shared one early UI failure across both cases. Therefore the old SOP FAIL did not establish a SOP source regression. The new complete run reaches the SOP case and retains its existing content/schema/evidence assertions unchanged.

## Preserved old evidence and equivalent current tests

The exact old expectations remain recoverable at the baseline commit:

- `apps/desktop/src/testCompanyOpenCode.ts`: early provisional-label gate; history Markdown expectation.
- `tests/native-opencode/company.cjs`: terminology success read from persisted `session.issue.text`; reference/restart persistence assertions.
- Original replay snapshots/logs: `/tmp/oncall-ade-regression-review/original/`. The unchanged baseline full fixture exits 1 after 10 PASS checkpoints; original source assertions remain **16 FAIL / 4 PASS**. They are not relabeled.

The replacement retains the same synthetic assigned cases, registered tools, model/source fixture and actual desktop entry. It confirms both automatic calls completed with bound final receipts. Once a previous runtime/session has invalidated the temporary note, an **explicit user recheck** produces a new current answer. It asserts complete analysis, current readings, next step, historical label, one inert case/chat row and no evidence/review/side effects. Exact call counts include that one explicit recheck and exclude the preceding CLI control; no continuation or implicit retry is allowed. On actual process restart, only the fixed receipt may reappear and no new request may occur.

Fixed integer `rendered` test markers are emitted only after these assertions; no reply text is logged. For terminology tests, a marker also confirms the expected synthetic operational action occurs in the actual UI answer. SQLite separately must omit that narrative/action/draft. Unknown/restricted/failed sources and secret controls retain their original rejection expectations. Natural history text must retain its literal Markdown characters and content, with no HTML elements or links; unchanged SOP rendering checks still execute.

## Every original source FAIL

H = first history/feedback case; S = second SOP case. Each row remains an original FAIL in archived results.

| Original row | Synthetic term | Classification and current conclusion |
| --- | --- | --- |
| H01 history | password reset | Genuine row-join regression plus obsolete persistence predicate; fixed and new equivalent test PASS |
| S01 SOP | password reset | Obsolete shared UI gate caused collateral failure; unchanged SOP behavior now verified PASS |
| H02 history | bearer token expiration | Same genuine join defect + obsolete persistence; fixed, PASS |
| S02 SOP | bearer token expiration | Collateral old gate; now verified PASS |
| H03 history | OAuth authorization configuration | Same genuine join defect + obsolete persistence; fixed, PASS |
| S03 SOP | OAuth authorization configuration | Collateral old gate; now verified PASS |
| H04 feedback | credential rotation | Same genuine join defect + obsolete persistence; fixed, PASS |
| S04 SOP | credential rotation | Collateral old gate; now verified PASS |
| H05 feedback | Passwords were reset successfully. | Same genuine join defect + obsolete persistence; fixed, PASS |
| S05 SOP | Passwords were reset successfully. | Collateral old gate; now verified PASS |
| H06 feedback | 請先更新 passwords。 | Same genuine join defect + obsolete persistence; fixed, PASS |
| S06 SOP | 請先更新 passwords。 | Collateral old gate; now verified PASS |
| H07 feedback | Password reset: pending. | Same genuine join defect + obsolete persistence; fixed, PASS |
| S07 SOP | Password reset: pending. | Collateral old gate; now verified PASS |
| H08 feedback | Maintenance: password reset required; API keys 輪替完成。 | Same genuine join defect + obsolete persistence; fixed, PASS |
| S08 SOP | Maintenance: password reset required; API keys 輪替完成。 | Collateral old gate; now verified PASS |

The four original secret-reference negative assertions also pass unchanged. None of these 16 rows is left unverified by the current equivalent test. This is not a claim that the original stale predicates now pass.

## Replay and limits

```sh
node --experimental-strip-types --test tests/ticket-investigation-ui.cjs
node tests/native-opencode/fixture.cjs --company "$APP/Contents/MacOS/oncall-ade"
node tests/operational-acceptance/independent-terminology.cjs "$APP/Contents/MacOS/oncall-ade"
node tests/operational-acceptance/reference-retention.cjs "$APP/Contents/MacOS/oncall-ade"
```

The new two UI unit tests first failed on the baseline (9 PASS / 2 FAIL); the reviewed fix produces 11 PASS. All root UI unit suites produce 198 PASS. Full current reference/source and security counts, exact commit/tree and logs are in the handoff manifest. The original 48-case matrix is unchanged: its separate longer SOP/comparison narrative acceptance gaps remain outside this repair. Tests do not claim simultaneous long-term retention of two leased answers, live company compatibility, Windows native execution or changes to upstream OpenCode logs. No previous rejected rewrite was retried or split. No push or deployment is authorized by this report.
