# Existing transient-note lifetime repair

Exact base: `a1c1b179a75186ad1f6e27b8a2cbf5f49e4ce813`.
Worktree: `/tmp/oncall-ade-parallel-transient-lifecycle-fix`.

The old store only hid a note while `cloud_chat` was false. Switching back to
OpenCode made that same note eligible again. Source/identity checks likewise
compared current values without recording that a prior transition had revoked
permission. No runtime/request lease was attached to the note.

## Scoped change

- Mode changes revoke and clear the existing notes. Workspace reconciliation and
  reads prune notes whose case source, generation, assignment, chat, reset,
  company, engine, enablement or reply-link binding is no longer current.
- Revocation is shared by existing in-memory copies; restoring a former setting
  or holding an earlier Board clone does not renew the note.
- Only an already-permitted transient narrative can receive the new runtime
  lease. The lease is checked before delivery and every projection. Runtime
  replacement/shutdown/exit, a subsequent request/session generation, a failed
  runtime probe, or changed observed runtime context revokes it.
- Existing probe observations of path, configuration, agents and providers are
  reduced to a memory-only opaque change detector. Config/auth file metadata
  detects creation, replacement, edits and removal without reading auth files.
  No credential/account value, change detector, lease or narrative is serialized
  or logged. Existing authenticated transport and source/reference checks remain.
- No transient permission gate is broadened. No SOP/comparison feature, source
  qualification, reference persistence, version, release or deployment change.

Shared integration hunks: `main.rs` invokes lifetime pruning after transitions
and before read projection; `model/dispatch.rs` revokes on mode change;
`native/runtime.rs` owns the runtime lease context; `native/protocol.rs` attaches
it only to an already validated transient reply. `native/mod.rs` and `model.rs`
only expose those scoped helpers. Runtime test constructors were updated for the
shared child-liveness handle. The implementation resides in existing
`model/local_reply.rs`, `native/protocol/transient_reply.rs` and new
`native/reply_lifetime.rs`.

## Reproduction and results

```sh
export PATH=/Users/stanley/.local/share/oncall-ade/runtime:$PATH
export CARGO_TARGET_DIR=/tmp/oncall-ade-transient-lifecycle-target
cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml -- --test-threads=1
node tests/operational-acceptance/transient-lifecycle.cjs
node tests/operational-acceptance/output-transient-negative.cjs "$CARGO_TARGET_DIR/debug/oncall-ade"
node tests/operational-acceptance/independent-terminology.cjs "$CARGO_TARGET_DIR/debug/oncall-ade" follow
node tests/operational-acceptance/independent-terminology.cjs "$CARGO_TARGET_DIR/debug/oncall-ade" retry
node tests/operational-acceptance/independent-terminology.cjs "$CARGO_TARGET_DIR/debug/oncall-ade" general
node apps/desktop/node_modules/typescript/bin/tsc --noEmit -p apps/desktop/tsconfig.json
```

The lifecycle fixture instruments only ignored desktop test assets and uses fresh
synthetic HOME/profile/ports. It restores normal assets and builds afterward.
Initial UI acceptance assertions remain unchanged. Each route requires three
actual accepted model replies: before a mode roundtrip, after that roundtrip,
and after a runtime recheck. Earlier messages must remain fixed receipts. The
follow route also requires a newer case generation. Its private fixture copy
requires the first follow to reuse the verified continuation and later follows
to use fresh sessions, because unverified notes cannot authorize continuation.
The original fixture and original 48-case matrix are unmodified.

The existing SQLite/restart audit is reused: raw prose absent from all durable
tables, no new evidence/turn from the note, empty outbox, real process restart,
and no automatic request. Profile preservation and worker cleanup are checked.

Observed: lifecycle 3/3 (9 tested replies, plus 2 preludes), original matrix 18/18
for the assigned three routes, hostile-output controls 5/5, Rust 518 passed / zero
failed / 10 ignored, TypeScript and diff checks passed. Lifecycle and Rust logs:
`/tmp/oncall-ade-transient-lifecycle-desktop.log` and
`/tmp/oncall-ade-transient-lifecycle-tests.log`.

## Limits

Only synthetic accounts and local mock destinations were exercised. The account,
model and destination change detector uses existing OpenCode probe observations
and local config/auth metadata. A remote identity/destination change that OpenCode
does not expose through either remains unobservable; this patch adds no remote
polling or new credential-reading endpoint. Ten existing ignored Rust tests remain
ignored. The other 30 matrix routes were outside this worker's verification scope.

Field-specific identity/destination/model changes, auth-file mutation and runtime
exit are synthetic unit negatives. The desktop tests specifically exercise mode
roundtrips, runtime replacement/reprobe, fresh request and case generations,
non-resumption of unverified turns, SQLite boundaries and fresh-process restart.

Final unchanged-matrix evidence directories:
`/tmp/ade-integration-terms-yRb0Uz` (follow 6/6),
`/tmp/ade-integration-terms-DDTngf` (retry 6/6),
`/tmp/ade-integration-terms-bvqdvn` (general 6/6).
Final hostile-output log: `/tmp/oncall-ade-transient-lifecycle-negative.log` (5/5).
