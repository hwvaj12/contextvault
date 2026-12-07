---
name: contextvault
description: Use when an agent needs to attach ContextVault workspace files inside a project, save edits back, or detach and recover an interrupted workspace session.
---

# ContextVault

Attach → use ordinary files → save → detach. Keep source history separate from the enclosing project.
Choose the deployment already configured by the user; no particular application or knowledge structure is required.

## Server-free local workspace

Use Python 3.9+ and Git. Obtain `local/contextvault-local` from the reviewed ContextVault revision and copy it into a tools directory.
The helper requires no additional Python packages.

Use a project configuration containing `store` and `folder`, resolved relative to that configuration:

```json
{"store":"../private-workspaces/reference.git","folder":"./context/reference"}
```

1. Create the store parent and checkout parent directories.
2. Initialize a new dedicated bare store once with `python3 /tools/contextvault-local init --config contextvault.json`.
3. Attach with `python3 /tools/contextvault-local attach --config contextvault.json`.
4. Read and edit the attached files needed for the task.
5. Stop all writers before saving.
6. Save with `python3 /tools/contextvault-local save --config contextvault.json --writers-stopped`.
7. Detach with `python3 /tools/contextvault-local detach --config contextvault.json --writers-stopped`.

Detach saves remaining changes by default. Add `--discard` only for an explicit decision to discard unpublished edits.
On conflict, retain the checkout and resolve differences before retrying. Transfer a settled store before checkout on another host.
The legacy checkout/checkin commands remain available. Git does not preserve empty directories; check-in includes ignored files.

## Managed service workspace

Use Node.js 18+ and matching reviewed SDK/CLI package archives:

```sh
npm install --ignore-scripts /artifacts/contextvault-sdk-0.1.0.tgz /artifacts/contextvault-cli-0.1.0.tgz
```

Use the installed `node_modules/.bin/contextvault` executable. Obtain an API origin, scoped credential, and authorized workspace ID.
Load `CV_API_URL` and `CV_API_KEY` through the host environment. Keep credentials outside commands and workspace files.
Copy the CLI's `contextvault.example.json` into the project and set its workspace ID, source path, mount path, and mode.
`sourcePath: "."` selects the complete workspace; another path selects an existing file or directory.

1. Create the mount parent and a private session parent outside the project.
2. Attach with `contextvault attach --config /project/.contextvault.json --attachment reference --state-dir /private/sessions/job --agent-label agent --task work --reason requested`.
3. Retain the returned `attachment.privateStatePath` with the job record.
4. Read and edit files through `attachment.path`.
5. Renew active leases with `contextvault heartbeat --session /private/sessions/job`, normally once per minute.
6. Stop all writers before saving or detaching.
7. Save with `contextvault save --session /private/sessions/job --writers-stopped` when work continues.
8. Finish with `contextvault detach --session /private/sessions/job --writers-stopped`.

Detach saves by default; `--discard` explicitly discards unpublished edits. Read-only attachments reject save. Detach closes them without publication.
Selected paths retain a complete private checkout; they do not narrow authorization.

## Completion and recovery

Exclude attachment paths from enclosing project commits. Verify exit status and publication outcome before reporting saved changes.
The application owns consistent database backups, agent shutdown, and graceful-close integration.
A skill cannot guarantee cleanup after abrupt termination.

For service failures, preserve attachment files and private state. Stop controllers and writers, then run:

```sh
contextvault reconcile --session /private/sessions/job --controllers-stopped --writers-stopped
```

Never delete files or start a replacement publication while the previous save remains uncertain.
MCP `destroy_workspace` aborts; it does not save edits. Use these attachment commands for project filesystem integration.
