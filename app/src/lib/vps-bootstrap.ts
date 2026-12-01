/**
 * Shared / dedicated VPS OpenWA bootstrap (SSH).
 * Runs scripts/vps/bootstrap-openwa.sh remotely — idempotent when healthy.
 */
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { env } from "./env";
import { setSetting } from "./settings";

const execFileAsync = promisify(execFile);

export type SharedOpenWaReady = {
  ip: string;
  baseUrl: string;
  apiKey: string;
  alreadyRunning: boolean;
};

function vpsHost() {
  return (process.env.WA_VPS_HOST || "").trim();
}

function vpsUser(override?: string) {
  return (
    (override || "").trim() ||
    (process.env.WEBDOCK_SSH_USER || "").trim() ||
    (process.env.WA_VPS_USER || "admin").trim()
  );
}

function sshKeyPath() {
  return (
    (process.env.WEBDOCK_SSH_KEY || "").trim() ||
    (process.env.WA_VPS_SSH_KEY || "").trim()
  );
}

function publicBaseUrl(ip: string, forceHostUrl = false) {
  if (!forceHostUrl) {
    const fromEnv = (process.env.WA_OPENWA_PUBLIC_URL || "").trim().replace(/\/$/, "");
    if (fromEnv) return fromEnv;
  }
  const port = (process.env.OPENWA_PORT || "2785").trim();
  return `http://${ip}:${port}`;
}

function remoteBootstrapPath() {
  return (
    process.env.WA_BOOTSTRAP_REMOTE || "/home/admin/scripts/vps/bootstrap-openwa.sh"
  ).trim();
}

function localBootstrapDir() {
  // app/src/lib → repo root scripts/vps
  return path.resolve(process.cwd(), "..", "scripts", "vps");
}

function parseBootstrapOut(stdout: string) {
  const apiKey = (stdout.match(/^OPENWA_API_KEY=(.+)$/m)?.[1] || "").trim();
  const localBase = (stdout.match(/^OPENWA_BASE_URL=(.+)$/m)?.[1] || "").trim();
  const alreadyRunning = /already running/i.test(stdout);
  return { apiKey, localBase, alreadyRunning };
}

async function sshTo(
  host: string,
  remoteCmd: string,
  opts?: { user?: string; timeoutMs?: number }
) {
  const h = String(host || "").trim();
  if (!h) throw new Error("SSH host is empty");
  const user = vpsUser(opts?.user);
  const timeoutMs = opts?.timeoutMs ?? 180_000;

  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=25",
    "-o",
    "StrictHostKeyChecking=accept-new",
    `${user}@${h}`,
    remoteCmd,
  ];
  const key = sshKeyPath();
  if (key) args.unshift("-i", key);

  const { stdout, stderr } = await execFileAsync("ssh", args, {
    timeout: timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
  return { stdout: String(stdout || ""), stderr: String(stderr || "") };
}

async function scpTo(host: string, localFiles: string[], remoteDir: string, user?: string) {
  const h = String(host || "").trim();
  if (!h) throw new Error("SCP host is empty");
  const u = vpsUser(user);
  await sshTo(h, `mkdir -p ${JSON.stringify(remoteDir)}`, { user: u, timeoutMs: 60_000 });

  const args = [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=25",
    "-o",
    "StrictHostKeyChecking=accept-new",
    ...localFiles,
    `${u}@${h}:${remoteDir.replace(/\/?$/, "/")}`,
  ];
  const key = sshKeyPath();
  if (key) args.unshift("-i", key);

  await execFileAsync("scp", args, {
    timeout: 120_000,
    maxBuffer: 4 * 1024 * 1024,
    windowsHide: true,
  });
}

/**
 * Ensure OpenWA on an arbitrary host (shared WA_VPS_HOST or dedicated Webdock IP).
 * Uploads bootstrap scripts when missing, then runs them.
 */
export async function ensureOpenWaOnHost(
  host: string,
  opts?: { user?: string; persistPanelSettings?: boolean; forceHostPublicUrl?: boolean }
): Promise<SharedOpenWaReady> {
  const h = String(host || "").trim();
  if (!h) throw new Error("OpenWA host IP/hostname is empty");

  const user = vpsUser(opts?.user);
  const remoteDir = path.posix.dirname(remoteBootstrapPath()) || "/home/admin/scripts/vps";
  const remoteScript = remoteBootstrapPath();

  // Best-effort: upload local scripts so a fresh VPS can bootstrap without git.
  try {
    const dir = localBootstrapDir();
    const files = [
      path.join(dir, "bootstrap-openwa.sh"),
      path.join(dir, "docker-compose.openwa.yml"),
    ];
    await scpTo(h, files, remoteDir, user);
    await sshTo(h, `chmod +x ${JSON.stringify(remoteScript)}`, { user, timeoutMs: 30_000 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    // Continue if remote already has the script (shared VPS path).
    try {
      await sshTo(h, `test -x ${JSON.stringify(remoteScript)}`, { user, timeoutMs: 30_000 });
    } catch {
      throw new Error(
        `Could not upload OpenWA bootstrap to ${h} and remote script missing: ${msg}`
      );
    }
  }

  const { stdout, stderr } = await sshTo(h, `bash ${JSON.stringify(remoteScript)}`, {
    user,
    timeoutMs: 300_000,
  });
  const combined = `${stdout}\n${stderr}`;
  const parsed = parseBootstrapOut(combined);
  if (!parsed.apiKey) {
    throw new Error(
      `Bootstrap did not return OPENWA_API_KEY on ${h}. Output: ${combined.slice(-800)}`
    );
  }

  const baseUrl = publicBaseUrl(h, opts?.forceHostPublicUrl === true);
  if (opts?.persistPanelSettings !== false) {
    await setSetting("openwa_base_url", baseUrl);
    await setSetting("openwa_api_key", parsed.apiKey);
  }

  return {
    ip: h,
    baseUrl,
    apiKey: parsed.apiKey,
    alreadyRunning: parsed.alreadyRunning,
  };
}

/** Ensure OpenWA is up on the shared VPS; persist panel gateway settings. */
export async function ensureSharedOpenWa(): Promise<SharedOpenWaReady> {
  const host = vpsHost();
  if (!host) throw new Error("WA_VPS_HOST is not set — cannot bootstrap shared OpenWA");
  return ensureOpenWaOnHost(host, { forceHostPublicUrl: false });
}

export function sharedVpsConfigured() {
  return Boolean(vpsHost());
}

/** Health probe against the public OpenWA URL (no SSH). */
export async function probeSharedOpenWa(baseUrl?: string, apiKey?: string) {
  const url = (baseUrl || publicBaseUrl(vpsHost() || "127.0.0.1")).replace(/\/$/, "");
  const res = await fetch(`${url}/api/health`, {
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  const text = await res.text();
  return { ok: res.ok, http: res.status, body: text.slice(0, 200), apiKeyHint: Boolean(apiKey) };
}

export function sharedEnvSummary() {
  return {
    host: vpsHost() || null,
    user: vpsUser(),
    publicUrl: vpsHost() ? publicBaseUrl(vpsHost()) : null,
    remoteScript: remoteBootstrapPath(),
    provider: env("WA_PROVIDER", "mock"),
  };
}
