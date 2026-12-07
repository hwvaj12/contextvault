# ContextVault North Star

ContextVault lets any project attach another workspace as ordinary filesystem files, save changes back, and detach the temporary content.
The next attachment receives the saved version.

## Core contract

1. Attach a workspace, folder, or file at a chosen project path.
2. Use its content through ordinary filesystem operations.
3. Save intended changes back to the source workspace.
4. Detach temporary content after a verified save or explicit discard.

Saving can happen during execution or as part of detachment.
Failed or uncertain saves preserve the files and recovery information needed to resolve the outcome.
Independent writers must not silently overwrite an accepted newer version.
Detachment removes only owned temporary content.

## Ownership

The consuming application chooses the content, its meaning, and the files loaded into an agent's context.
It also owns agent execution, application-consistent capture, writer shutdown, and graceful-close integration.
ContextVault owns the selected workspace's checkout, save boundary, and temporary-content cleanup.
A host can attach different context or instructions for different projects and agents.

## Deployment

The workflow can run as a local utility or through a shared service.
Git and S3 are storage choices around the workflow.
Each deployment must state its supported sources, conflict behavior, and recovery limits.
A managed workspace and an arbitrary existing filesystem folder or bucket prefix have different adoption requirements.

See the [attachment guide](quickstart/attachments.md) for implemented commands and configuration.
