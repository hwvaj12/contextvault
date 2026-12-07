import { afterAll, beforeAll, afterEach, expect, it, vi } from "vitest";
import { mkdtemp, realpath, mkdir, readFile, writeFile, rm, lstat, symlink, unlink, access } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContextVaultClient } from "../../sdk/typescript/src/client";
import { startWorkspaceServer } from "../helpers/workspace-server.mjs";

let server: any;
let root: string;
let client: ContextVaultClient;
let sequence = 0;
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "cv-attachments-"));
  server = await startWorkspaceServer({ backend: process.env.CV_TEST_BACKEND ?? "git" });
  client = new ContextVaultClient({ baseUrl: server.client.baseUrl, apiKey: server.client.keyA, maxRetries: 0, fetch: (...args) => globalThis.fetch(...args) });
}, 30000);
afterEach(() => vi.restoreAllMocks());
afterAll(async () => { await server?.dispose(); if (root) await rm(root, { recursive: true, force: true }); });
const stopped = { writersStopped: true } as const;
async function seed() {
  const session = await client.openWorkspace({ create: { customerId: server.client.customerA, name: "attachment" }, mode: "read-write", agentLabel: "test", task: "seed", reason: "acceptance", stateDirectory: join(root, "seed-" + sequence++) });
  await mkdir(join(session.path, "selected"));
  await mkdir(join(session.path, "selected/empty"));
  await writeFile(join(session.path, "selected/note.md"), "original");
  await writeFile(join(session.path, "selected/old.md"), "delete me");
  await writeFile(join(session.path, "outside.md"), "preserve outside selection");
  await session.finalize(stopped); const id = session.workspaceId; await session.cleanup(stopped); return id;
}
async function attach(workspaceId: string, extra: any = {}) {
  const project = join(root, "project-" + sequence++); await mkdir(project);
  await writeFile(join(project, "app.txt"), "project owned");
  return client.attachWorkspace({ workspaceId, projectDirectory: project, mountPath: "context", sourcePath: "selected", stateDirectory: join(root, "state-" + sequence++), mode: "read-write", agentLabel: "test", task: "edit", reason: "acceptance", ...extra });
}

it("attaches normal files, saves, resumes, detaches, and checks out exact updated content", async () => {
  const id = await seed(); const a = await attach(id);
  expect((await lstat(a.path)).isSymbolicLink()).toBe(true);
  expect(await readFile(join(a.path, "note.md"), "utf8")).toBe("original");
  await writeFile(join(a.path, "note.md"), "saved");
  await writeFile(join(a.path, "binary"), Buffer.from([0, 255, 10]));
  await unlink(join(a.path, "old.md"));
  await a.save(stopped);
  expect(await readFile(join(a.path, "note.md"), "utf8")).toBe("saved");
  await writeFile(join(a.path, "note.md"), "saved at detach");
  const resumed = await client.resumeAttachment(a.privateStatePath);
  await resumed.detach(stopped);
  await expect(lstat(a.path)).rejects.toMatchObject({ code: "ENOENT" });
  await expect(access(a.session.path)).rejects.toBeDefined();
  expect(await readFile(join(a.projectDirectory, "app.txt"), "utf8")).toBe("project owned");
  await resumed.detach(stopped);
  const b = await attach(id, { sourcePath: "." });
  expect(await readFile(join(b.path, "selected/note.md"), "utf8")).toBe("saved at detach");
  expect(await readFile(join(b.path, "selected/binary"))).toEqual(Buffer.from([0, 255, 10]));
  expect((await lstat(join(b.path, "selected/empty"))).isDirectory()).toBe(true);
  await expect(access(join(b.path, "selected/old.md"))).rejects.toBeDefined();
  expect(await readFile(join(b.path, "outside.md"), "utf8")).toBe("preserve outside selection");
  await b.detach({ ...stopped, discard: true });
});

it("supports a single file and explicit discard without publishing edits", async () => {
  const id = await seed(); const a = await attach(id, { sourcePath: "selected/note.md" });
  await writeFile(a.path, "discarded"); await a.detach({ ...stopped, discard: true });
  const b = await attach(id); expect(await readFile(join(b.path, "note.md"), "utf8")).toBe("original"); await b.detach({ ...stopped, discard: true });
});

it("ends read-only attachments without publishing and rejects save", async () => {
  const id = await seed(); const a = await attach(id, { mode: "read-only" });
  await writeFile(join(a.path, "note.md"), "unpublished local edit");
  await expect(a.save(stopped)).rejects.toBeDefined(); await a.detach(stopped);
  const reader = await attach(id);
  expect(await readFile(join(reader.path, "note.md"), "utf8")).toBe("original");
  await reader.detach({ ...stopped, discard: true });
});

it("preserves occupied targets and rejects traversal, private-state overlap, and symlink parents", async () => {
  const id = await seed(); const project = join(root, "unsafe-" + sequence++); await mkdir(project);
  await writeFile(join(project, "occupied"), "owned");
  for (const options of [{ mountPath: "occupied" }, { mountPath: "../escape" }, { sourcePath: "../escape" }, { mountPath: ".git/context" }, { stateDirectory: join(project, "state") }]) {
    await expect(attach(id, { projectDirectory: project, ...options })).rejects.toBeDefined();
  }
  expect(await readFile(join(project, "occupied"), "utf8")).toBe("owned");
  await symlink(root, join(project, "redirect"));
  await expect(attach(id, { projectDirectory: project, mountPath: "redirect/context" })).rejects.toBeDefined();
});

it("retains the attachment and bytes on revision conflict", async () => {
  const id = await seed(); const a = await attach(id); const b = await attach(id);
  await writeFile(join(a.path, "note.md"), "winner"); await a.detach(stopped);
  await writeFile(join(b.path, "note.md"), "retain conflict");
  await expect(b.detach(stopped)).rejects.toMatchObject({ code: "REVISION_CONFLICT" });
  expect(await readFile(join(b.path, "note.md"), "utf8")).toBe("retain conflict");
  await access(b.privateStatePath);
  await expect(b.reconcile(stopped)).rejects.toBeDefined();
  const failCleanup = vi.spyOn(b.session, "cleanup").mockRejectedValueOnce(new Error("interrupted cleanup"));
  await expect(b.detach({ ...stopped, discard: true })).rejects.toThrow("interrupted cleanup");
  failCleanup.mockRestore();
  const recovering = await client.resumeAttachment(b.privateStatePath);
  await recovering.reconcile(stopped);
  await expect(lstat(b.path)).rejects.toMatchObject({ code: "ENOENT" });
  const reader = await attach(id);
  expect(await readFile(join(reader.path, "note.md"), "utf8")).toBe("winner");
  await reader.detach({ ...stopped, discard: true });
});

it("reconciles lost acknowledgement after server acceptance without publishing twice", async () => {
  const id = await seed(); const a = await attach(id); await writeFile(join(a.path, "note.md"), "recover me");
  const original = globalThis.fetch; let lost = false;
  const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const response = await original(input, init);
    if (!lost && String(input).endsWith("/finalize")) {
      lost = true;
      const operation = await response.json();
      await client.operations.wait(operation.id); // Publish fully before dropping the acknowledgement.
      throw new TypeError("lost acknowledgement");
    }
    return response;
  });
  await expect(a.detach(stopped)).rejects.toBeDefined(); spy.mockRestore(); expect(lost).toBe(true);
  expect(await readFile(join(a.path, "note.md"), "utf8")).toBe("recover me");
  await expect(a.detach({ ...stopped, discard: true })).rejects.toBeDefined();
  const accepted = await (await original(server.client.baseUrl + "/v1/workspaces/" + id, { headers: { "X-API-Key": server.client.keyA } })).json();
  const resumed = await client.resumeAttachment(a.privateStatePath); await resumed.reconcile(stopped);
  const reconciled = await (await original(server.client.baseUrl + "/v1/workspaces/" + id, { headers: { "X-API-Key": server.client.keyA } })).json();
  expect(reconciled.version).toBe(accepted.version);
  await expect(lstat(a.path)).rejects.toMatchObject({ code: "ENOENT" });
  const b = await attach(id); expect(await readFile(join(b.path, "note.md"), "utf8")).toBe("recover me"); await b.detach({ ...stopped, discard: true });
});

it("refuses to remove a replacement link or directory", async () => {
  const a = await attach(await seed()); await unlink(a.path); await mkdir(a.path); await writeFile(join(a.path, "user.txt"), "keep");
  await expect(a.detach({ ...stopped, discard: true })).rejects.toBeDefined();
  expect(await readFile(join(a.path, "user.txt"), "utf8")).toBe("keep");
  expect(await readFile(join(a.session.path, "selected/note.md"), "utf8")).toBe("original");
});

it("discards an allocated checkout after a missing source prevents attachment", async () => {
  let failure: any;
  try { await attach(await seed(), { sourcePath: "missing-folder" }); } catch (error) { failure = error; }
  expect(failure.attachmentStatePath).toBeTruthy();
  const resumed = await client.resumeAttachment(failure.attachmentStatePath);
  await resumed.detach({ ...stopped, discard: true });
  await expect(access(resumed.session.path)).rejects.toBeDefined();
  expect(resumed.attachmentState).toBe("detached");
});
