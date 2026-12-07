# Attachment workflow verification

Date: 2026-12-06.
Environment: macOS, Node.js 22.12.0, Python 3.9.6, local Git, and LocalStack 4.14.0.
The tests used disposable files, isolated services, and a dedicated S3 emulator container.
No live consumer data moved.

## Results

| Check | Result |
| --- | --- |
| TypeScript SDK build | Passed |
| Service build | Passed |
| `npm test` | 494 tests passed across 92 files |
| `npm run test:local` | 12 real-Git tests passed |
| S3 `npm run test:attachments` | 10 tests passed across two files |
| `npm run test:docs -- --self-test` | 45 passed |
| Changed documentation links | 57 local links and anchors verified |
| Generic and local skill validation | Both passed |
| Independent skill forward-test | Disposable unrelated project completed attach/save/detach and fresh checkout |
| Code review | Findings fixed; final review had no findings |

The default repository run includes the Git attachment tests.
The S3 run selected a unique `contextvault-tests/` prefix and dummy LocalStack credentials.
It exercised actual service publication and installed SDK/CLI artifacts from a fresh consumer directory.
The owned S3 test container was removed after verification.

## Verified behavior

Ordinary edits through attachments survive save, detach, and a new checkout.
Service selection covers whole workspaces, folders, and single files.
Binary data, deletion, empty service-workspace directories, and unselected files survive correctly.
Local Git does not preserve empty directories.
Read-only service attachments do not publish local edits.
Conflict, replacement paths, and uncertain publication preserve recoverable files.
A lost acknowledgement after completed publication reconciles without a second accepted revision.
Explicit discard can settle known failed saves and failed source-path installation.
Interrupted cleanup after conflict also resumes through reconciliation.
Legacy local checkout/checkin commands remain compatible.

## Retained corrections and limits

Initial acceptance tests failed because attachment commands and SDK methods were absent.
The isolated checkout initially needed locked service, SDK, and browser dependencies before runtime checks could execute.
Review found missing discard paths after conflict and failed installation, plus interrupted-discard recovery.
Regression tests reproduced each issue before its fix.
The lost-acknowledgement test waits for terminal publication before hiding the response, distinguishing acceptance from queued processing.

This is focused feature verification, not a rerun of the complete workspace release matrix.
Production AWS/IAM, Windows, physical remote hosts, raw S3-prefix import, and automatic consumer checkpoints remain outside this evidence.
The parallel Museek restore trial remains separate; this change preserves its legacy local commands without changing Museek.
