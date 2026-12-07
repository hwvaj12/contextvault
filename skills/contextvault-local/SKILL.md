---
name: contextvault-local
description: Use when an agent needs server-free ContextVault checkout, attachment, save, or detachment through a private local workspace store.
---

ContextVault attaches ordinary editable files to a project, saves them back, and removes the temporary checkout.
This local mode needs Python 3.9+ and Git. It does not need the ContextVault HTTP service or API credentials.

## Install and configure

1. Copy `local/contextvault-local` from the reviewed ContextVault revision into your tools directory.
2. Invoke the copied utility with `python3 /absolute/tools/contextvault-local`.
3. Configure one dedicated store and one absent checkout folder in `contextvault.json`.

```json
{"store":"../private-data/context.git","folder":"./attached-context"}
```

Paths resolve relative to the configuration file. The store is a dedicated bare Git repository, not an arbitrary notes folder.
The checkout becomes a real project folder with its own Git metadata. Keep it outside the enclosing project's commits.

## Attach, save, and detach

1. Initialize a new store once with `python3 /absolute/tools/contextvault-local init --config contextvault.json`.
2. Attach files with `python3 /absolute/tools/contextvault-local attach --config contextvault.json`.
3. Read and edit ordinary files inside the configured folder.
4. Stop every writer before saving or detaching.
5. Save while continuing with `python3 /absolute/tools/contextvault-local save --config contextvault.json --writers-stopped`.
6. Save and detach with `python3 /absolute/tools/contextvault-local detach --config contextvault.json --writers-stopped`.
7. Verify command success and the returned revision before reporting completion.

For explicit discard, use `detach --config contextvault.json --writers-stopped --discard`.
Discard removes only the validated checkout and publishes no pending edits. An untouched empty store has no revision.
The legacy `checkout` and `checkin --detach` commands remain supported. They also require stopped writers, although older syntax cannot enforce that assertion.
For an original-format checkout marker, use legacy `checkin` once to upgrade ownership metadata before using new save/detach commands.

## Failure and portability

If save or detach fails, preserve the checkout. A rejected non-fast-forward push leaves the source revision and working files intact.
Inspect the store and reconcile competing edits before retrying. Never force-push automatically.
A failed cleanup can follow successful publication; verify the store revision before repeating any destructive action.
Do not infer successful detachment from chat closure. The application must call detach before shutdown and handle failures.

Use one controller and stop all writers during capture. This utility does not supervise agents or provide hostile-process isolation.
For databases, prepare an application-consistent backup before save. Transfer the complete settled store before checkout on another host.
Git preserves regular files and executable bits. Empty directories need recreation. Check-in includes ignored files.
Symlinks, hardlinks, nested repositories, and special files cannot be captured. Keep credentials outside the checkout.
Use trusted local files and Git configuration. Do not run a syncing tool against the store during publication.
