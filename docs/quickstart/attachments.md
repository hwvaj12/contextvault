# Attach, save, and detach

ContextVault attaches workspace files inside another project's filesystem.
An agent uses ordinary file operations, saves changes back to the source workspace, and detaches temporary content.
Different projects can attach different files, including optional instructions or preferences.
ContextVault does not choose their meaning or automatically insert every file into a model prompt.

## Select a deployment

| Deployment | Source | Requirements | Configuration |
| --- | --- | --- | --- |
| Local utility | Dedicated private bare Git store | Python 3.9+ and Git; no service | `store` and `folder` |
| Shared service | ContextVault-managed workspace on Git or S3 | Installed TypeScript SDK or CLI, API origin, scoped credential | Versioned named attachments |

The local utility is the server-free implementation from the local-workspace workstream.
Its existing `checkout` and `checkin --detach` commands remain compatible with consumers such as Museek.
The shared service adds current authorization, leases, revision conflict checks, and durable HTTP recovery.
An arbitrary existing folder or S3 prefix is not automatically a managed workspace in either deployment.
Import or explicitly copy intended files into the selected workspace before using it.

## Use the local utility

Use a reviewed ContextVault checkout. The helper has no Python package dependencies.

1. Copy `local/contextvault-local` into your tools directory.
2. Create `contextvault.json` in the consuming project.

```json
{
  "store": "../private-workspaces/reference.git",
  "folder": "./context/reference"
}
```

3. Create the store parent and checkout parent directories.
4. Initialize a new dedicated store once.

```sh
python3 /tools/contextvault-local init --config contextvault.json
```

5. Attach the workspace.

```sh
python3 /tools/contextvault-local attach --config contextvault.json
```

6. Edit files under the configured folder.
7. Stop every process that writes those files.
8. Save changes while retaining the checkout.

```sh
python3 /tools/contextvault-local save --config contextvault.json --writers-stopped
```

9. Detach after saving remaining changes.

```sh
python3 /tools/contextvault-local detach --config contextvault.json --writers-stopped
```

Use `detach --discard --writers-stopped` only when unpublished edits should be discarded.
The local utility checks in the complete checkout, including ignored files.
Git does not preserve empty directories; recreate them or represent them with an intentional file.
Keep credentials outside the workspace. Use trusted local Git configuration and one controller per checkout.
On conflict or failure, retain the checkout and resolve the source difference before retrying.
Transfer the settled store to another host before a fresh checkout there.
The utility does not automatically synchronize the store between machines.

## Install the service clients

Use matching package archives from a reviewed build.
The [installed client quickstart](clients.md#produce-local-artifacts) gives exact producer commands.
Registry publication is not assumed.

1. Install the matching SDK and CLI artifacts in the consumer.

```sh
npm install --ignore-scripts /artifacts/contextvault-sdk-0.1.0.tgz /artifacts/contextvault-cli-0.1.0.tgz
```

2. Add the consumer's executables to your command path.

```sh
export PATH="$PWD/node_modules/.bin:$PATH"
```

3. Configure the service origin.

```sh
export CV_API_URL=http://127.0.0.1:3000
```

4. Load a scoped credential through your credential provider.

```sh
export CV_API_KEY
```

The operator supplies an existing managed workspace ID and current access.
Creating or discovering workspaces uses the service's existing authorized APIs or MCP administration tools.
The attachment configuration does not grant access or select storage credentials.

## Configure service attachments

Copy the installed CLI's `contextvault.example.json` to `.contextvault.json` in the consuming project.
The CLI ships `config.schema.json` for editor validation.

```json
{
  "version": 1,
  "attachments": {
    "reference": {
      "workspaceId": "your-workspace-id",
      "sourcePath": "reference",
      "mountPath": "context/reference",
      "mode": "read-write"
    }
  }
}
```

`sourcePath` selects an existing workspace file or directory. Use `.` for the complete workspace.
`mountPath` selects a new project-relative file or directory attachment.
Its parent must already exist. Paths cannot escape the project or source workspace or use control names such as `.git`.
`mode` is explicitly `read-only` or `read-write`.
Unknown fields and configuration versions fail validation.
Credentials, API origins, private state paths, and application-specific content do not belong in this configuration.

## Run service attachments

1. Create the project mount parent and private session parent.
2. Exclude attachment paths from the enclosing project's commits.
3. Open a named attachment using a new private state directory.

```sh
contextvault attach --config /project/.contextvault.json --attachment reference \
  --state-dir /private/sessions/task-123 \
  --agent-label existing-agent --task update-reference --reason requested-work
```

4. Retain the returned `attachment.privateStatePath` with the job record.
5. Read and edit files at `attachment.path`.
6. Renew the lease while the agent works, normally once per minute.

```sh
contextvault heartbeat --session /private/sessions/task-123
```

7. Stop every writer before saving.
8. Save a checkpoint when work should continue.

```sh
contextvault save --session /private/sessions/task-123 --writers-stopped
```

9. Stop every writer before detaching.
10. Save remaining edits and detach the workspace.

```sh
contextvault detach --session /private/sessions/task-123 --writers-stopped
```

Detach saves by default. Explicit `--discard` aborts remaining unpublished edits instead.
Read-only attachments reject save and detach without publishing changed content.
Read-only mode controls service publication; filesystem permissions do not isolate an agent with the same host identity.

The TypeScript [SDK](../../sdk/typescript/README.md#attach-workspace-files-to-a-project) exposes the same workflow for production application hosts.
Python, PHP, and MCP still use their existing lower-level workspace operations.
They do not yet expose the new attachment aliases.

## Filesystem and publication boundaries

Service attachments are owned symlinks to a private complete checkout outside the project.
The agent must have filesystem access to both paths, including inside containers.
This provides ordinary filesystem access; it is not an OS mount or hostile-code sandbox.
Use absolute real paths without symlink ancestors. Windows has not been verified.

The selected path does not restrict service permissions or download only that path.
Saving captures the complete source workspace so unselected files remain intact.
The enclosing project and attached content keep separate publication histories.
ContextVault does not edit project Git configuration or run project commits.
A project commit and a ContextVault save do not form one atomic transaction.

The application owns consistent database checkpoints and other domain-specific capture.
Stop writers or use the application's backup API before saving a database file.
Neither workflow promises cleanup when a chat closes or a process is killed.
The host owns graceful shutdown and subsequent recovery.

## Recover service attachments

1. Stop every controller and writer using the affected attachment.
2. Retain the private state directory and checkout.
3. Reconcile the original command with current scoped credentials.

```sh
contextvault reconcile --session /private/sessions/task-123 \
  --controllers-stopped --writers-stopped
```

4. Inspect the returned outcome before resuming work.

Reconciliation completes an interrupted save or detach using the retained command identity.
An accepted save is not republished merely because its response was lost.
A successful publication and a failed local cleanup remain separate outcomes.
Cleanup retries remove only the recorded attachment, never replacement user files.
Private recovery records remain after content cleanup.
Conflicts preserve the checkout for resolution; ContextVault does not merge edits automatically.
After a known failed save, explicit discard can remove the rejected checkout.
A failed attachment with a known run and absent source path also supports explicit discard.
Uncertain opening or publication must reconcile before discard.
A later authorization failure does not prove an earlier save failed.
Never replace uncertain state with a new session or delete it to force progress.
