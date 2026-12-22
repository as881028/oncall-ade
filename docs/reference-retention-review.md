# Qualified history reply retention repair

Scope: integration on `a1c1b179a75186ad1f6e27b8a2cbf5f49e4ce813`, with the separately reviewed runtime/lifetime repair `b34afdadcebcf6a0772d725a7c52bc3af97813e0` cherry-picked first. This is an existing history/feedback retention defect repair. It adds no SOP or comparison display capability and changes no source/content validator.

## Reproduction and decision

The source worker's synthetic feedback entry passed its visible-answer assertion, but the receipt-only database check failed with `raw reply/question persisted`. A private, non-serializable `QualifiedReply` did not protect the adjacent serializable strings: `unverified` constructed `InvestigationIssue.text`; `finish_with_issue` copied it into the conversation and case; storage persisted both. This established persistence of the qualified reference-informed model narrative, not persistence of full tool packets or actual credentials.

The repair runs only after the existing complete output and current-request checks in `Request::execute`. A private reference qualification must exactly match all three fields, empty evidence, no proofs and the current ticket. A live runtime lease is required. The validated fields move to `Narrative`; the serializable `Turn` retains only a fixed receipt. Missing qualification/binding fails closed. Monitoring qualification is untouched.

## Reviewed boundaries

1. **Authority:** no caller-provided flag or deserialized reference grant. The existing registered history/feedback qualifier is the only constructor. Delivery additionally requires the live investigation action, exact ticket and generation, current chat/question, claimed model job, and existing case/source checks. Ordinary analysis-input permission cannot substitute for a reference's case binding.
2. **Content/source:** all existing schema, registration, credential/ambiguous-value, private-data, scope, excluded-value and reference-copy checks run unchanged before retention conversion. No new provider or destination, no new tool permission.
3. **Evidence:** reference notes have empty evidence/proofs. They cannot become a verified turn, continuation, advice, outbound draft or current-case evidence. Existing independently verified evidence and the separate raw final receipt retain their existing contracts.
4. **Retention:** the live Board conversation and case issue contain a fixed receipt. `Narrative`, its reference qualifier and lease are not serializable; `State.local_replies` is skipped. Rendering changes only the authorized WebView export clone. A reference qualification that somehow reaches durable `unverified` delivery is rejected instead of taking the old text-saving fallback. No database migration or old-data deletion is performed.
5. **Lifetime:** the integrated worker lease covers runtime revision/process lifetime and configured identity-file metadata. Mode/runtime/source/case/chat changes revoke notes; a fresh process cannot restore them. Reference display uses the same lease plus exact case generation/source and current authorization. No credentials or internal endpoint values are stored as lease identifiers.

## Executable checks

- `node tests/operational-acceptance/reference-retention.cjs "$APP/Contents/MacOS/oncall-ade"`: six unchanged real feedback-entry assertions, then conversation/case/SQLite tables, empty outbox, no evidence/advice/retry, actual desktop restart and no new model request. Includes neutral and five ordinary operational descriptions.
- Rust `qualified_history_retention_requires_exact_case_fields_and_live_lease`: exact fields/case, absent/revoked lease, altered fields, injected evidence, serialization/deserialization and revocation.
- Existing local reply unit tests additionally exercise a qualified reference without an analysis-input capability, wrong-case qualification despite an input capability, general-route rejection and assignment revocation.
- Original 48-case matrix and 45 current desktop cases remain unchanged. Existing credential/scope/storage negatives and worker lifecycle/source/output tests must be reported separately, with their real counts; this patch does not resolve the ten longer SOP/comparison narratives.

## Limits

This prevents new ADE persistence of this qualified reference narrative. It does not erase existing history, change upstream OpenCode logs, promise memory zeroization, or claim all ADE text is transient. The already authorized raw Ticket final-text receipt is a separate local memory view and may contain text rejected for adoption. Authorized typed current-case/monitoring evidence has a separate durable contract. Company formats/services and Windows native execution are not verified by synthetic macOS tests. No release, deployment or publication is implied by this document.
