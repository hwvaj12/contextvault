import { lstat, mkdir, readlink, symlink, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { localError } from "./errors";
import { inside, readJson, safeDirectory, saveJson, syncDirectory } from "./files";
import { validatePortablePath } from "./manifest";
import { LocalWorkspaceSession, type OpenWorkspaceOptions, type StoppedWriters } from "./session";
import type { ContextVaultClient } from "./client";

export interface AttachWorkspaceOptions extends OpenWorkspaceOptions {
  /** Existing absolute project directory with no symlink ancestry. */
  projectDirectory: string;
  /** New project-relative attachment. Its parent directory must already exist. */
  mountPath: string;
  /** Workspace-relative file/directory, or '.' for the complete workspace. */
  sourcePath?: string;
  /** New absolute private directory outside the project; retain it for recovery. */
  stateDirectory: string;
}
interface AttachmentRecord {
  schemaVersion: 1;
  projectDirectory: string;
  mountPath: string;
  sourcePath: string;
  privateStatePath: string;
  options: OpenWorkspaceOptions;
  phase: "attaching" | "attached" | "detaching" | "removing" | "detached";
  policy: "save" | "discard" | null;
  linkIdentity: string | null;
}
const stopped = (options: StoppedWriters) => {
  if (options?.writersStopped !== true) throw localError("INVALID_REQUEST", "Stop every writer and pass writersStopped: true");
};
const identity = (stat: { dev: number; ino: number }) => `${stat.dev}:${stat.ino}`;
const contains = (parent: string, child: string) => { const r = relative(parent, child); return !r || (!isAbsolute(r) && r !== ".." && !r.startsWith(".." + sep)); };
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";
function paths(options: AttachWorkspaceOptions) {
  if (!isAbsolute(options.projectDirectory) || !isAbsolute(options.stateDirectory)) throw localError("INVALID_REQUEST", "Project and private state directories must be absolute");
  const projectDirectory = resolve(options.projectDirectory);
  const stateDirectory = resolve(options.stateDirectory);
  validatePortablePath(options.mountPath);
  const sourcePath = options.sourcePath ?? ".";
  if (sourcePath !== ".") validatePortablePath(sourcePath);
  if (contains(projectDirectory, stateDirectory) || contains(stateDirectory, projectDirectory)) throw localError("INVALID_REQUEST", "Private state and project directories must not overlap");
  return { projectDirectory, stateDirectory, mountPath: options.mountPath, sourcePath };
}

/** Cooperative filesystem attachment. Use one controller and stop writers for lifecycle mutations. */
export class WorkspaceAttachment {
  private busy = false;
  private constructor(private readonly client: ContextVaultClient, private readonly record: AttachmentRecord, private local: LocalWorkspaceSession | null) {}
  get session(): LocalWorkspaceSession { if (!this.local) throw localError("INVALID_TRANSITION", "Reconcile the incomplete attachment first"); return this.local; }
  get path() { return inside(this.record.projectDirectory, this.record.mountPath); }
  get projectDirectory() { return this.record.projectDirectory; }
  get privateStatePath() { return this.record.privateStatePath; }
  get attachmentState() { return this.record.phase; }
  private get target() { const root = join(dirname(this.privateStatePath), "session", "workspace"); return this.record.sourcePath === "." ? root : inside(root, this.record.sourcePath); }
  private persist() { return saveJson(this.privateStatePath, this.record); }
  private async exclusive<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw localError("INVALID_TRANSITION", "An attachment command is already running");
    this.busy = true;
    try { return await work(); }
    catch (error) {
      if (error instanceof Error && Object.isExtensible(error)) Object.defineProperty(error, "attachmentStatePath", { value: this.privateStatePath, enumerable: true, configurable: true });
      throw error;
    } finally { this.busy = false; }
  }
  static async open(client: ContextVaultClient, options: AttachWorkspaceOptions): Promise<WorkspaceAttachment> {
    const checked = paths(options);
    await safeDirectory(checked.projectDirectory); await safeDirectory(dirname(checked.stateDirectory));
    const mount = inside(checked.projectDirectory, checked.mountPath);
    await safeDirectory(dirname(mount));
    try { await lstat(mount); throw localError("INVALID_REQUEST", "Attachment target already exists"); } catch (error) { if (!missing(error)) throw error; }
    await mkdir(checked.stateDirectory, { mode: 0o700 }); await syncDirectory(dirname(checked.stateDirectory));
    const record: AttachmentRecord = { schemaVersion: 1, projectDirectory: checked.projectDirectory, mountPath: checked.mountPath, sourcePath: checked.sourcePath,
      privateStatePath: join(checked.stateDirectory, "attachment.json"), phase: "attaching", policy: null, linkIdentity: null,
      options: { workspaceId: options.workspaceId, create: options.create, stateDirectory: join(checked.stateDirectory, "session"), mode: options.mode, agentLabel: options.agentLabel, task: options.task, reason: options.reason } };
    const attachment = new WorkspaceAttachment(client, record, null);
    await attachment.persist();
    return attachment.exclusive(async () => { attachment.local = await client.openWorkspace(record.options); await attachment.install(); return attachment; });
  }
  static async resume(client: ContextVaultClient, privateStatePath: string): Promise<WorkspaceAttachment> {
    if (!isAbsolute(privateStatePath) || resolve(privateStatePath) !== privateStatePath) throw localError("INVALID_REQUEST", "Use the absolute attachment.json path");
    const record = await readJson(privateStatePath) as AttachmentRecord;
    if (!record || record.schemaVersion !== 1 || record.privateStatePath !== privateStatePath || !record.options || !["attaching", "attached", "detaching", "removing", "detached"].includes(record.phase)
      || ![null, "save", "discard"].includes(record.policy) || (record.linkIdentity !== null && typeof record.linkIdentity !== "string")) throw localError("INVALID_REQUEST", "Invalid attachment record");
    const directory = dirname(privateStatePath); const stat = await lstat(directory);
    if ((stat.mode & 0o077) !== 0) throw localError("INVALID_REQUEST", "Attachment state directory must be private");
    paths({ ...record.options, projectDirectory: record.projectDirectory, mountPath: record.mountPath, sourcePath: record.sourcePath, stateDirectory: directory });
    if (record.options.stateDirectory !== join(directory, "session")) throw localError("INVALID_REQUEST", "Attachment session location differs from its private directory");
    let session: LocalWorkspaceSession | null = null;
    try { session = await client.resumeWorkspace(join(directory, "session", "state.json")); }
    catch (error) {
      if (!missing(error) || record.phase !== "attaching") throw error;
      // Missing state permits a new opening only when no session directory exists at all.
      try { await lstat(join(directory, "session")); throw localError("INVALID_TRANSITION", "Incomplete local session allocation; retain its files for recovery"); }
      catch (allocationError) { if (!missing(allocationError)) throw allocationError; }
    }
    return new WorkspaceAttachment(client, record, session);
  }
  private async verifyLink(allowMissing = false) {
    await safeDirectory(this.record.projectDirectory); await safeDirectory(dirname(this.path));
    let stat;
    try { stat = await lstat(this.path); } catch (error) { if (allowMissing && missing(error)) return false; throw error; }
    if (!stat.isSymbolicLink() || await readlink(this.path) !== this.target || (this.record.linkIdentity !== null && identity(stat) !== this.record.linkIdentity)) throw localError("INVALID_REQUEST", "Attachment was replaced; preserve the replacement and original checkout");
    return true;
  }
  private async install() {
    await safeDirectory(dirname(this.target));
    const source = await lstat(this.target);
    if (source.isSymbolicLink() || (!source.isFile() && !source.isDirectory())) throw localError("INVALID_REQUEST", "Select an existing regular file or directory");
    await safeDirectory(dirname(this.path));
    try { await symlink(this.target, this.path, source.isDirectory() ? "dir" : "file"); await syncDirectory(dirname(this.path)); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error; await this.verifyLink(); }
    this.record.linkIdentity = identity(await lstat(this.path)); this.record.phase = "attached"; await this.persist();
  }
  save(options: StoppedWriters): Promise<void> {
    return this.exclusive(async () => {
      stopped(options);
      if (this.record.phase !== "attached") throw localError("INVALID_TRANSITION", "Reconcile or finish the existing attachment workflow first");
      await this.verifyLink(); await this.session.checkpoint(options);
    });
  }
  detach(options: StoppedWriters & { discard?: boolean }): Promise<void> {
    return this.exclusive(async () => {
      stopped(options); if (this.record.phase === "detached") return;
      const policy = options.discard ? "discard" : "save";
      if (this.record.phase === "attaching" && policy !== "discard") throw localError("INVALID_TRANSITION", "Reconcile the attachment before saving, or explicitly discard its known run");
      if (policy === "discard" && this.session.hasPendingCommand) throw localError("INVALID_TRANSITION", "Reconcile the uncertain command before discarding");
      if (this.record.phase === "attached" || this.record.phase === "attaching") {
        // Reading run also rejects an incomplete opening without a known server identity.
        this.session.run;
        await this.verifyLink(policy === "discard"); this.record.policy = policy; this.record.phase = "detaching"; await this.persist();
      } else if (this.record.policy !== policy) {
        if (this.record.phase !== "detaching" || policy !== "discard") throw localError("INVALID_TRANSITION", "Resume the recorded detach policy through reconciliation");
        // An explicit discard may settle a known failed save, but never an uncertain command.
        this.record.policy = "discard"; await this.persist();
      }
      await this.finishDetach(options);
    });
  }
  private async finishDetach(options: StoppedWriters) {
    if (this.record.phase === "detaching") {
      await this.verifyLink(this.record.policy === "discard");
      if (this.record.policy === "discard") {
        if (this.session.hasPendingCommand) throw localError("INVALID_TRANSITION", "Reconcile the uncertain command before discarding");
        if (this.session.run.state === "active") await this.session.abort({ ...options, reason: "Explicit attachment discard" });
      } else {
        await this.session.finalize(options);
        if (this.session.run.state !== "finalized") throw localError("INVALID_TRANSITION", "Detach requires a successful save");
      }
      this.record.phase = "removing"; await this.persist();
    }
    if (this.record.phase === "removing") {
      if (await this.verifyLink(true)) { await unlink(this.path); await syncDirectory(dirname(this.path)); }
      await this.session.cleanup(options);
      this.record.phase = "detached"; await this.persist();
    }
  }
  reconcile(options: StoppedWriters): Promise<void> {
    return this.exclusive(async () => {
      stopped(options); if (this.record.phase === "detached") return;
      if (!this.local) this.local = await this.client.openWorkspace(this.record.options);
      // Once discard is explicit and no command is uncertain, do not replay a rejected save.
      // Removing also follows an already-settled terminal outcome; only local cleanup remains.
      if (!this.session.hasPendingCommand && (this.record.phase === "removing" || (this.record.phase === "detaching" && this.record.policy === "discard"))) {
        await this.finishDetach(options); return;
      }
      await this.session.reconcile(options);
      if (this.record.phase === "attaching") await this.install();
      else if (this.record.phase === "detaching" || this.record.phase === "removing") await this.finishDetach(options);
      else await this.verifyLink();
    });
  }
  heartbeat() { return this.exclusive(() => this.session.heartbeat()); }
  status() { return this.exclusive(() => this.session.status()); }
}
