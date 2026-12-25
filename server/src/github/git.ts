import { execFile } from "node:child_process";
import { createHmac, timingSafeEqual } from "node:crypto";
import { cpSync, existsSync, mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { config } from "../config.js";

const exec = promisify(execFile);

export async function git(cwd: string, args: string[], timeoutMs = 120_000) {
  const { stdout } = await exec("git", args, {
    cwd,
    timeout: timeoutMs,
    maxBuffer: 20 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  });
  return stdout.trim();
}

export const workspaceDir = (projectId: number) => path.join(config.dataDir, "workspaces", String(projectId));

function authUrl(url: string) {
  if (!config.githubToken || !/^https:\/\/github\.com\//.test(url)) return url;
  return url.replace("https://github.com/", `https://x-access-token:${config.githubToken}@github.com/`);
}

/** Shallow clone of a GitHub repo into the project's workspace. */
export async function cloneRepo(projectId: number, repoUrl: string, branch: string) {
  const dir = workspaceDir(projectId);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.dirname(dir), { recursive: true });
  const args = ["clone", "--depth", "50", "--no-tags"];
  if (branch) args.push("--branch", branch);
  args.push(authUrl(repoUrl), dir);
  await exec("git", args, { timeout: 300_000, env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  return dir;
}

/** Brings the workspace to the pushed commit. */
export async function checkoutCommit(dir: string, branch: string, sha: string, isRemote: boolean) {
  if (isRemote) await git(dir, ["fetch", "--depth", "50", "origin", branch], 300_000);
  await git(dir, ["checkout", "-f", "--detach", sha]);
}

export async function headCommit(dir: string): Promise<string | null> {
  if (!existsSync(path.join(dir, ".git"))) return null;
  try {
    return await git(dir, ["rev-parse", "HEAD"]);
  } catch {
    return null;
  }
}

/** Copies a folder into a fresh git repo so pushes can be simulated on it (demo and local folders). */
export async function initDemoWorkspace(projectId: number, sourceDir: string) {
  const dir = workspaceDir(projectId);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.dirname(dir), { recursive: true });
  cpSync(sourceDir, dir, { recursive: true, filter: (src) => !/[\\/](node_modules|\.git)([\\/]|$)/.test(src) });
  await git(dir, ["init", "-q", "-b", "main"]);
  await git(dir, ["add", "-A"]);
  await git(dir, ["-c", "user.name=Cost Advisor Demo", "-c", "user.email=demo@example.invalid", "commit", "-q", "-m", "Initial commit"]);
  return dir;
}

export async function commitAll(dir: string, message: string) {
  await git(dir, ["add", "-A"]);
  await git(dir, ["-c", "user.name=Cost Advisor Demo", "-c", "user.email=demo@example.invalid", "commit", "-q", "-m", message]);
  return git(dir, ["rev-parse", "HEAD"]);
}

export async function changedFiles(dir: string, from: string, to: string) {
  const out = await git(dir, ["diff", "--name-status", from, to]);
  const added: string[] = [];
  const modified: string[] = [];
  const removed: string[] = [];
  for (const line of out.split("\n").filter(Boolean)) {
    const [st, file] = line.split(/\t/);
    (st.startsWith("A") ? added : st.startsWith("D") ? removed : modified).push(file);
  }
  return { added, modified, removed };
}

/** GitHub webhook signature check (X-Hub-Signature-256). */
export function verifySignature(secret: string, rawBody: string | Buffer, header: string | undefined) {
  if (!header || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from("sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex"));
  const got = Buffer.from(header);
  return expected.length === got.length && timingSafeEqual(expected, got);
}

export function sign(secret: string, rawBody: string) {
  return "sha256=" + createHmac("sha256", secret).update(rawBody).digest("hex");
}
