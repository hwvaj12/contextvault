# ContextVault attachments

## Approved outcome

Attach a managed workspace as ordinary filesystem content inside any project. Save changes back to the same workspace. Detach temporary content after publication, or discard explicitly. Storage remains backend-neutral.

## Design

Reuse the TypeScript durable local session. Expose the checkout, a subfolder, or a file through an owned symlink. Keep the complete source checkout and private state outside the project. Capture the complete workspace to preserve unselected paths.

Add TypeScript attachment methods, CLI commands, versioned generic JSON configuration, and a distributable agent skill. Keep service permissions and optimistic revision checks authoritative. A selected path is not a narrower permission grant.

Save uses checkpoint and retains the attachment. Detach saves with finalize by default; explicit discard uses abort. Read-only detach ends the run without publishing. Remove only the recorded link after a known successful terminal outcome. Preserve files after conflict, expiry, or uncertain publication. Reconciliation resumes original durable commands.

## Integration with the parallel local workstream

Incorporated `origin/codex/local-workspace-roundtrip` at `87a3741` without changing the other chat's branch.
Preserve the server-free Python utility and legacy checkout/checkin commands used by the Museek trial.
Add attach/save/detach aliases and tests there while keeping service attachment configuration distinct.
Museek remains a consumer; its state-selection and automatic capture remain outside this generic implementation.

## Tasks and checks

- [x] Add real HTTP lifecycle acceptance tests; observe failure before implementation.
- [x] Implement SDK attachment ownership, capture, publication, recovery, and cleanup.
- [x] Add CLI attach/save/detach and generic configuration with strict validation.
- [x] Package the reusable skill and validate a realistic agent scenario.
- [x] Update README, architecture, SDK, CLI, and quickstart documentation.
- [x] Run Git and selected nonproduction S3 journeys where available, build, regression tests, and review.

## Acceptance

A normal filesystem edit through a project attachment survives save and detach, then appears on a new checkout. Binary data, empty directories, deletion, and unselected files survive correctly. Project files remain separate. Collision and replacement checks preserve user files. Conflict or lost publication acknowledgement preserves recovery data. Restart resumes the recorded attachment.

POSIX symlinks require filesystem access to the private checkout. This is an attachment, not an OS mount or hostile-process isolation. Windows and physical remote hosts require separate verification. Existing arbitrary S3 prefixes require import before becoming managed workspaces. No chat-close cleanup guarantee is implied.

## Verification record

See [attachment verification](../verification/attachments.md) for observed results, review fixes, and evidence limits.
