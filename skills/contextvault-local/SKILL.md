---
name: contextvault-local
description: Attach a private versioned folder to a local project, check in changes, and detach the checkout without running a server.
---

Use Python 3.9+ and Git on a trusted host. Copy local/contextvault-local from the same ContextVault revision into your tools directory. Invoke it with python3.

1. Configure one dedicated store and one absent destination in a private project configuration file.
2. Initialize the store once with `python3 contextvault-local init --config contextvault.json`.
3. Attach files with `python3 contextvault-local checkout --config contextvault.json`.
4. Work inside the configured folder. Exclude that folder from the enclosing project's commits.
5. Stop all writers before capture. For databases, create an application-consistent backup before check-in.
6. Publish and detach with `python3 contextvault-local checkin --config contextvault.json --detach`.
7. Verify the returned revision and command exit status. An empty store has no revision.
8. On conflict, preserve the checkout and reconcile edits with the current store revision before retrying.

Configuration example:

```json
{"store":"../private-data/agent-context.git","folder":"./attached-context"}
```

Paths resolve relative to the configuration. The store is a private bare Git repository. Use a new dedicated subfolder under your chosen storage root. Git stores regular files and executable bits. Empty directories need recreation. Do not include credentials, unrelated files, or nested repositories. Check-in includes ignored files. Use this only with trusted files and Git configuration. One process owns a checkout. Stop syncing or copying the store during publication. Transfer the entire settled store to the new host or make it available through the filesystem before checkout.
