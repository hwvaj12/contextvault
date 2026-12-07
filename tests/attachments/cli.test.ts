import { afterAll, beforeAll, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, lstat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { ContextVaultClient } from "../../sdk/typescript/src/client";
import { startWorkspaceServer } from "../helpers/workspace-server.mjs";
let root: string; let server: any; let sdk: ContextVaultClient;
const execute = promisify(execFile);
let executable: string;
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), "cv-installed-attachment-"));
  const source = resolve(import.meta.dirname, "../..");
  await mkdir(join(root, "packages"));
  for (const folder of ["sdk/typescript", "cli"]) await execute("npm", ["pack", "--ignore-scripts", "--pack-destination", join(root, "packages")], { cwd: join(source, folder) });
  await mkdir(join(root, "consumer")); await writeFile(join(root, "consumer/package.json"), '{"private":true}');
  await execute("npm", ["install", "--offline", "--ignore-scripts", "--no-audit", "--no-fund", join(root, "packages/contextvault-sdk-0.1.0.tgz"), join(root, "packages/contextvault-cli-0.1.0.tgz")], { cwd: join(root, "consumer") });
  executable = join(root, "consumer/node_modules/.bin/contextvault");
  server = await startWorkspaceServer({ backend: process.env.CV_TEST_BACKEND ?? "git" });
  sdk = new ContextVaultClient({ baseUrl: server.client.baseUrl, apiKey: server.client.keyA });
}, 30000);
afterAll(async () => { await server?.dispose(); if (root) await rm(root, { recursive: true, force: true }); });
async function cli(args: string[], expected = 0) {
  let result: any;
  try { result = await execute(executable, args, { env: { PATH: process.env.PATH, CV_API_URL: server.client.baseUrl, CV_API_KEY: server.client.keyA }, timeout: 20000 }); expect(expected).toBe(0); }
  catch (error: any) { if (!error.stdout) throw error; expect(error.code, error.stderr).toBe(expected); result = error; }
  expect(result.stdout).not.toContain(server.client.keyA); return JSON.parse(result.stdout);
}
it("installs standalone packages, loads generic project configuration, saves and detaches across CLI processes", async () => {
  const seed = await sdk.openWorkspace({ create: { customerId: server.client.customerA, name: "cli-attachment" }, mode: "read-write", agentLabel: "test", task: "seed", reason: "acceptance" });
  await writeFile(join(seed.path, "note.md"), "first"); await seed.finalize({ writersStopped: true }); await seed.cleanup({ writersStopped: true });
  const project = join(root, "project"); await mkdir(project);
  const config = join(project, ".contextvault.json");
  await writeFile(config, JSON.stringify({ version: 1, attachments: { reference: { workspaceId: seed.workspaceId, mountPath: "context", sourcePath: ".", mode: "read-write" } } }));
  const state = join(root, "attachment-state");
  const a = await cli(["attach", "--config", config, "--attachment", "reference", "--state-dir", state, "--agent-label", "test", "--task", "edit", "--reason", "acceptance"]);
  expect(a.attachment.path).toBe(join(project, "context"));
  expect(a.attachment.privateStatePath).toBe(join(state, "attachment.json"));
  await writeFile(join(a.attachment.path, "note.md"), "second");
  await cli(["save", "--session", state, "--writers-stopped"]);
  await cli(["heartbeat", "--session", state]); await cli(["status", "--session", state]);
  await writeFile(join(a.attachment.path, "note.md"), "third");
  await cli(["detach", "--session", state, "--writers-stopped"]);
  await expect(lstat(a.attachment.path)).rejects.toMatchObject({ code: "ENOENT" });
  const reopened = await cli(["attach", "--config", config, "--attachment", "reference", "--state-dir", join(root, "again"), "--agent-label", "test", "--task", "verify", "--reason", "acceptance"]);
  expect(await readFile(join(reopened.attachment.path, "note.md"), "utf8")).toBe("third");
  await cli(["detach", "--session", reopened.attachment.privateStatePath, "--discard", "--writers-stopped"]);
});
it("rejects invalid configuration, unknown selections, and missing stopped-writer assertions", async () => {
  const config = join(root, "bad.json");
  await writeFile(config, JSON.stringify({ version: 2, attachments: {} }));
  expect((await cli(["attach", "--config", config, "--attachment", "missing", "--state-dir", join(root, "bad-state"), "--agent-label", "test", "--task", "test", "--reason", "test"], 2)).ok).toBe(false);
  expect((await cli(["save", "--session", join(root, "missing")], 2)).ok).toBe(false);
  expect((await cli(["detach", "--session", join(root, "missing")], 2)).ok).toBe(false);
});
