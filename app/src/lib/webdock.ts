/**
 * Webdock API client — dedicated Hosted WA VPS (custom 1 vCPU / 2 GB / 15 GB).
 *
 * Provision path (no SSH):
 *  1) Ensure account user-script (OpenWA bootstrap)
 *  2) Create server with userScriptId (Webdock runs it after provision)
 *  3) Poll until running + IPv4
 *  4) pull-file /root/primefleet-openwa.env → OPENWA_API_KEY (Bearer token only)
 *
 * Token: WEBDOCK_API_TOKEN in env only (never commit).
 */
import fs from "node:fs";
import path from "node:path";
import { env } from "./env";

const API_BASE = "https://api.webdock.io/v1";

/** Written by scripts/vps/webdock-user-openwa.sh — fetched via authenticated API. */
export const OPENWA_RESULT_FILE = "/root/primefleet-openwa.env";
export const OPENWA_USER_SCRIPT_NAME = "Prime Fleet OpenWA bootstrap";
export const OPENWA_USER_SCRIPT_FILENAME = "webdock-user-openwa.sh";

export type WebdockServer = {
  slug: string;
  name?: string;
  status?: string;
  ipv4?: string | null;
  ipv6?: string | null;
  location?: string | null;
  profile?: string | null;
  image?: string | null;
};

export type WebdockProfile = {
  slug: string;
  name?: string;
  ram?: number;
  disk?: number;
  cpu?: { cores?: number; threads?: number };
  platform?: string | null;
};

export type WebdockImage = {
  slug: string;
  name?: string;
  webServer?: string | null;
  phpVersion?: string | null;
};

export type WebdockEvent = {
  id?: number;
  callbackId?: string;
  status?: string;
  message?: string;
  eventType?: string;
  serverSlug?: string;
  actionData?: string;
};

export type WebdockAccountScript = {
  id?: number;
  name?: string;
  filename?: string;
  slug?: string;
  content?: string;
  description?: string;
};

export type OpenWaResultFile = {
  status: string;
  apiKey: string;
  port: string;
  error: string;
  raw: string;
};

function token() {
  return (process.env.WEBDOCK_API_TOKEN || "").trim();
}

export function webdockConfigured() {
  return Boolean(token());
}

export function webdockEnvSummary() {
  return {
    configured: webdockConfigured(),
    locationId: env("WEBDOCK_LOCATION_ID", "dk"),
    profileSlug: env("WEBDOCK_PROFILE_SLUG", "") || null,
    imageSlug: env("WEBDOCK_IMAGE_SLUG", "") || null,
    userScriptId: env("WEBDOCK_USER_SCRIPT_ID", "") || null,
    cpuThreads: Number(env("WEBDOCK_CPU_THREADS", "1")) || 1,
    ramGb: Number(env("WEBDOCK_RAM_GB", "2")) || 2,
    diskGb: Number(env("WEBDOCK_DISK_GB", "15")) || 15,
    platform: env("WEBDOCK_PLATFORM", "epyc_vps"),
    resultFile: OPENWA_RESULT_FILE,
    sshRequired: false,
  };
}

type RequestResult<T> = {
  data: T;
  callbackId: string;
  status: number;
};

async function request<T>(
  method: string,
  pathName: string,
  body?: unknown
): Promise<RequestResult<T>> {
  const t = token();
  if (!t) throw new Error("WEBDOCK_API_TOKEN is not set");

  const res = await fetch(`${API_BASE}${pathName}`, {
    method,
    headers: {
      Authorization: `Bearer ${t}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });

  const callbackId = (res.headers.get("X-Callback-ID") || "").trim();
  const text = await res.text();
  let data: T = null as T;
  if (text) {
    try {
      data = JSON.parse(text) as T;
    } catch {
      if (!res.ok) {
        throw new Error(
          `Webdock ${method} ${pathName} failed (${res.status}): ${text.slice(0, 300)}`
        );
      }
      throw new Error(`Webdock ${method} ${pathName}: invalid JSON (${res.status})`);
    }
  }

  if (!res.ok && res.status !== 202) {
    const msg =
      data && typeof data === "object" && data !== null && "message" in data
        ? String((data as { message?: unknown }).message || "")
        : text.slice(0, 300);
    throw new Error(
      `Webdock ${method} ${pathName} failed (${res.status}): ${msg || res.statusText}`
    );
  }

  return { data, callbackId, status: res.status };
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function eventDone(status: string) {
  const st = status.toLowerCase();
  return (
    st === "finished" ||
    st === "complete" ||
    st === "completed" ||
    st === "success" ||
    st === "done"
  );
}

function eventFailed(status: string) {
  const st = status.toLowerCase();
  return st === "error" || st === "failed";
}

/** Poll /events until callback finishes (or timeout). */
export async function waitForCallback(
  callbackId: string,
  opts?: { timeoutMs?: number; intervalMs?: number }
) {
  const id = String(callbackId || "").trim();
  if (!id) return null;

  const timeoutMs = opts?.timeoutMs ?? 10 * 60_000;
  const intervalMs = opts?.intervalMs ?? 4_000;
  const started = Date.now();

  while (Date.now() - started < timeoutMs) {
    const { data } = await request<WebdockEvent[]>(
      "GET",
      `/events?callbackId=${encodeURIComponent(id)}&per_page=10`
    );
    const rows = Array.isArray(data) ? data : [];
    const hit = rows.find((e) => String(e.callbackId || "") === id) || rows[0];
    if (hit) {
      const st = String(hit.status || "");
      if (eventDone(st)) return hit;
      if (eventFailed(st)) {
        throw new Error(
          `Webdock callback ${id} failed: ${hit.message || hit.status || "error"}`
        );
      }
    }
    await sleep(intervalMs);
  }
  throw new Error(`Webdock callback ${id} timed out after ${Math.round(timeoutMs / 1000)}s`);
}

export async function ping() {
  return request<unknown>("GET", "/ping");
}

export async function listImages() {
  const { data } = await request<WebdockImage[]>("GET", "/images");
  return Array.isArray(data) ? data : [];
}

export async function listLocations() {
  const { data } = await request<Array<{ id?: string; name?: string }>>("GET", "/locations");
  return Array.isArray(data) ? data : [];
}

export async function getServer(slug: string) {
  const s = String(slug || "").trim();
  if (!s) throw new Error("Webdock server slug required");
  const { data } = await request<WebdockServer>("GET", `/servers/${encodeURIComponent(s)}`);
  return data;
}

export async function listServers(status: "all" | "active" | "suspended" = "active") {
  const { data } = await request<WebdockServer[]>(
    "GET",
    `/servers?status=${encodeURIComponent(status)}`
  );
  return Array.isArray(data) ? data : [];
}

export async function createCustomProfile(overrides?: {
  cpu_threads?: number;
  ram?: number;
  disk_space?: number;
  network_bandwidth?: number;
  platform?: string;
}) {
  const body = {
    cpu_threads: overrides?.cpu_threads ?? (Number(env("WEBDOCK_CPU_THREADS", "1")) || 1),
    ram: overrides?.ram ?? (Number(env("WEBDOCK_RAM_GB", "2")) || 2),
    disk_space: overrides?.disk_space ?? (Number(env("WEBDOCK_DISK_GB", "15")) || 15),
    network_bandwidth:
      overrides?.network_bandwidth ?? (Number(env("WEBDOCK_NETWORK_GBIT", "1")) || 1),
    platform: overrides?.platform ?? env("WEBDOCK_PLATFORM", "epyc_vps"),
  };
  const { data } = await request<WebdockProfile>("POST", "/profiles", body);
  if (!data?.slug) throw new Error("Webdock create profile returned no slug");
  return data;
}

export async function resolveProfileSlug() {
  const fixed = env("WEBDOCK_PROFILE_SLUG", "").trim();
  if (fixed) return fixed;
  try {
    const { getSetting, setSetting } = await import("./settings");
    const cached = (await getSetting("webdock_profile_slug")).trim();
    if (cached) return cached;
    const profile = await createCustomProfile();
    await setSetting("webdock_profile_slug", profile.slug);
    return profile.slug;
  } catch {
    const profile = await createCustomProfile();
    return profile.slug;
  }
}

/** Prefer plain Ubuntu (no LEMP) so Docker/OpenWA can install cleanly. */
export async function resolveImageSlug() {
  const fixed = env("WEBDOCK_IMAGE_SLUG", "").trim();
  if (fixed) return fixed;

  const images = await listImages();
  const score = (img: WebdockImage) => {
    const slug = String(img.slug || "").toLowerCase();
    const name = String(img.name || "").toLowerCase();
    const ws = String(img.webServer || "").toLowerCase();
    let s = 0;
    if (ws === "none" || !ws) s += 40;
    if (/ubuntu|jammy|noble|focal|debian|bookworm/.test(slug + name)) s += 30;
    if (/docker|cloud|minimal|bare/.test(slug + name)) s += 20;
    if (/lemp|lamp|wordpress|plesk|cpanel/.test(slug + name)) s -= 50;
    return s;
  };
  const ranked = [...images].sort((a, b) => score(b) - score(a));
  const best = ranked[0];
  if (!best?.slug) {
    throw new Error("No Webdock image found — set WEBDOCK_IMAGE_SLUG (from GET /v1/images)");
  }
  return best.slug;
}

export type CreateServerInput = {
  name: string;
  slug?: string;
  locationId?: string;
  profileSlug?: string;
  imageSlug?: string;
  userScriptId?: number | string;
};

export async function createServer(input: CreateServerInput) {
  const locationId = (input.locationId || env("WEBDOCK_LOCATION_ID", "dk")).trim();
  const profileSlug = (input.profileSlug || (await resolveProfileSlug())).trim();
  const imageSlug = (input.imageSlug || (await resolveImageSlug())).trim();
  const name = String(input.name || "").trim();
  if (!name) throw new Error("Webdock server name required");
  if (!locationId) throw new Error("WEBDOCK_LOCATION_ID is empty");

  const body: Record<string, unknown> = {
    name,
    locationId,
    profileSlug,
    imageSlug,
    virtualization: "kvm",
  };
  const slug = String(input.slug || "").trim().slice(0, 12);
  if (slug) body.slug = slug;

  const userScriptId =
    input.userScriptId !== undefined && input.userScriptId !== ""
      ? input.userScriptId
      : await ensureOpenWaUserScript();
  body.userScriptId = userScriptId;

  const result = await request<WebdockServer>("POST", "/servers", body);
  const server = result.data;
  const actualSlug = String(server?.slug || slug || "").trim();
  if (!actualSlug) {
    throw new Error("Webdock create server returned no slug");
  }
  return {
    server: { ...server, slug: actualSlug },
    callbackId: result.callbackId,
    userScriptId,
  };
}

export async function waitUntilRunning(
  slug: string,
  opts?: { timeoutMs?: number; intervalMs?: number; callbackId?: string }
) {
  if (opts?.callbackId) {
    try {
      await waitForCallback(opts.callbackId, {
        timeoutMs: opts.timeoutMs,
        intervalMs: opts.intervalMs,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (/failed/i.test(msg) && !/timed out/i.test(msg)) throw e;
    }
  }

  const timeoutMs = opts?.timeoutMs ?? 12 * 60_000;
  const intervalMs = opts?.intervalMs ?? 5_000;
  const started = Date.now();

  while (Date.now() - started < timeoutMs) {
    const server = await getServer(slug);
    const st = String(server.status || "").toLowerCase();
    const ip = String(server.ipv4 || "").trim();
    if (st === "running" && ip) return server;
    if (st === "error") {
      throw new Error(`Webdock server ${slug} entered error state`);
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `Webdock server ${slug} not running with IPv4 after ${Math.round(timeoutMs / 1000)}s`
  );
}

export async function stopServer(slug: string) {
  const s = String(slug || "").trim();
  if (!s) throw new Error("Webdock server slug required");
  return request<unknown>("POST", `/servers/${encodeURIComponent(s)}/actions/stop`);
}

export async function startServer(slug: string) {
  const s = String(slug || "").trim();
  if (!s) throw new Error("Webdock server slug required");
  return request<unknown>("POST", `/servers/${encodeURIComponent(s)}/actions/start`);
}

export function suggestSlug(licenseId: string) {
  const raw = `pf${String(licenseId || "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(-10)}`;
  return raw.slice(0, 12).toLowerCase() || `pf${Date.now().toString(36).slice(-8)}`;
}

/* ─── Account scripts + pull-file (SSH-less OpenWA) ─── */

export async function listAccountScripts() {
  const { data } = await request<WebdockAccountScript[]>("GET", "/account/scripts");
  return Array.isArray(data) ? data : [];
}

export async function createAccountScript(input: {
  name: string;
  filename: string;
  content: string;
  description?: string;
}) {
  const { data } = await request<WebdockAccountScript>("POST", "/account/scripts", {
    name: input.name,
    filename: input.filename,
    content: input.content,
    description: input.description || "",
  });
  if (!data?.id && !data?.slug) {
    throw new Error("Webdock create account script returned no id");
  }
  return data;
}

export async function updateAccountScript(
  scriptId: number | string,
  input: { name?: string; filename?: string; content?: string; description?: string }
) {
  const { data } = await request<WebdockAccountScript>(
    "PATCH",
    `/account/scripts/${encodeURIComponent(String(scriptId))}`,
    input
  );
  return data;
}

function resolveUserScriptPath() {
  const fromEnv = env("WEBDOCK_USER_SCRIPT_PATH", "").trim();
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  // Docker runner: /app/scripts/vps/… ; local: repo scripts/ or app/../scripts/
  const candidates = [
    path.resolve(process.cwd(), "scripts", "vps", OPENWA_USER_SCRIPT_FILENAME),
    path.resolve(process.cwd(), "..", "scripts", "vps", OPENWA_USER_SCRIPT_FILENAME),
    path.resolve(__dirname, "..", "..", "..", "scripts", "vps", OPENWA_USER_SCRIPT_FILENAME),
    path.resolve(
      process.cwd(),
      "..",
      "..",
      "prime-fleet-cloud",
      "scripts",
      "vps",
      OPENWA_USER_SCRIPT_FILENAME
    ),
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return candidates[0];
}

export function loadOpenWaUserScriptContent() {
  const filePath = resolveUserScriptPath();
  if (!fs.existsSync(filePath)) {
    throw new Error(
      `OpenWA user script missing at ${filePath}. Keep scripts/vps/${OPENWA_USER_SCRIPT_FILENAME} in the repo.`
    );
  }
  const content = fs.readFileSync(filePath, "utf8");
  if (!content.startsWith("#!")) {
    throw new Error("OpenWA user script must start with a shebang (#!/usr/bin/env bash)");
  }
  return { content, filePath };
}

/**
 * Ensure the OpenWA bootstrap account script exists on Webdock.
 * Prefers WEBDOCK_USER_SCRIPT_ID, then panel setting, else create/update by name.
 * Requires API token with Account Read/Write (or a pre-created script id).
 */
export async function ensureOpenWaUserScript(): Promise<string | number> {
  const pinned = env("WEBDOCK_USER_SCRIPT_ID", "").trim();
  if (pinned) return /^\d+$/.test(pinned) ? Number(pinned) : pinned;

  try {
    const { getSetting, setSetting } = await import("./settings");
    const cached = (await getSetting("webdock_user_script_id")).trim();
    if (cached) return /^\d+$/.test(cached) ? Number(cached) : cached;

    const { content } = loadOpenWaUserScriptContent();
    const scripts = await listAccountScripts();
    const existing = scripts.find(
      (s) =>
        String(s.name || "") === OPENWA_USER_SCRIPT_NAME ||
        String(s.filename || "") === OPENWA_USER_SCRIPT_FILENAME
    );

    let id: string | number;
    if (existing?.id != null) {
      await updateAccountScript(existing.id, {
        name: OPENWA_USER_SCRIPT_NAME,
        filename: OPENWA_USER_SCRIPT_FILENAME,
        content,
        description: "Prime Fleet Hosted WA — Docker OpenWA first-boot (no SSH)",
      });
      id = existing.slug || existing.id;
    } else {
      const created = await createAccountScript({
        name: OPENWA_USER_SCRIPT_NAME,
        filename: OPENWA_USER_SCRIPT_FILENAME,
        content,
        description: "Prime Fleet Hosted WA — Docker OpenWA first-boot (no SSH)",
      });
      id = created.slug || created.id!;
    }

    await setSetting("webdock_user_script_id", String(id));
    return id;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    throw new Error(
      `Could not ensure Webdock OpenWA user script. ` +
        `Either set WEBDOCK_USER_SCRIPT_ID to a pre-created script, ` +
        `or grant the API token Account Read/Write. Detail: ${msg}`
    );
  }
}

function decodePossiblyBase64(message: string) {
  const raw = String(message || "").trim();
  if (!raw) return "";
  // Already plain env text?
  if (raw.includes("OPENWA_API_KEY=") || raw.includes("STATUS=")) return raw;
  try {
    const decoded = Buffer.from(raw, "base64").toString("utf8");
    if (decoded.includes("OPENWA_API_KEY=") || decoded.includes("STATUS=") || decoded.length > 0) {
      return decoded;
    }
  } catch {
    /* keep raw */
  }
  return raw;
}

export function parseOpenWaResultFile(text: string): OpenWaResultFile {
  const raw = String(text || "");
  const get = (key: string) => {
    const m = raw.match(new RegExp(`^${key}=(.*)$`, "m"));
    return (m?.[1] || "").trim();
  };
  return {
    status: get("STATUS").toLowerCase() || "unknown",
    apiKey: get("OPENWA_API_KEY"),
    port: get("OPENWA_PORT") || "2785",
    error: get("ERROR"),
    raw: raw.slice(0, 2000),
  };
}

/**
 * Authenticated pull of a small file from the VPS (Base64 in event message).
 * Used to read OPENWA_API_KEY without SSH.
 */
export async function fetchServerFile(
  slug: string,
  filePath: string,
  opts?: { timeoutMs?: number; intervalMs?: number }
) {
  const s = String(slug || "").trim();
  if (!s) throw new Error("Webdock server slug required");
  const fp = String(filePath || "").trim();
  if (!fp) throw new Error("filePath required");

  const started = await request<unknown>("POST", `/servers/${encodeURIComponent(s)}/fetchFile`, {
    filePath: fp,
  });
  if (!started.callbackId) {
    throw new Error("Webdock fetchFile returned no X-Callback-ID");
  }
  const event = await waitForCallback(started.callbackId, {
    timeoutMs: opts?.timeoutMs ?? 90_000,
    intervalMs: opts?.intervalMs ?? 3_000,
  });
  const message = String(event?.message || event?.actionData || "");
  const text = decodePossiblyBase64(message);
  if (!text) {
    throw new Error(`Webdock fetchFile empty for ${fp}`);
  }
  return { text, callbackId: started.callbackId, event };
}

/** Try to read OpenWA result file; returns null if not ready yet (soft). */
export async function tryReadOpenWaResult(slug: string): Promise<OpenWaResultFile | null> {
  try {
    const { text } = await fetchServerFile(slug, OPENWA_RESULT_FILE, {
      timeoutMs: 60_000,
      intervalMs: 3_000,
    });
    return parseOpenWaResultFile(text);
  } catch {
    return null;
  }
}

/**
 * Deploy + execute the OpenWA account script on an existing server (recovery / retry).
 * Async — caller should poll tryReadOpenWaResult afterwards.
 */
export async function reinstallOpenWaViaScript(slug: string) {
  const s = String(slug || "").trim();
  if (!s) throw new Error("Webdock server slug required");
  const scriptId = await ensureOpenWaUserScript();

  const deployed = await request<{ id?: number }>(
    "POST",
    `/servers/${encodeURIComponent(s)}/scripts`,
    {
      scriptId,
      path: "/root/primefleet-openwa-bootstrap.sh",
      makeScriptExecutable: true,
      executeImmediately: true,
    }
  );

  // If deploy returned a script row id, also hit execute (some accounts need both).
  const rowId = deployed.data?.id;
  if (rowId != null) {
    try {
      await request<unknown>(
        "POST",
        `/servers/${encodeURIComponent(s)}/scripts/${rowId}/execute`
      );
    } catch {
      /* executeImmediately may already have run */
    }
  }

  return { callbackId: deployed.callbackId, scriptId, serverScriptId: rowId };
}

/** Public HTTP health probe (no secrets). */
export async function probeOpenWaHttp(ip: string, port = "2785") {
  const base = `http://${ip}:${port}`.replace(/\/$/, "");
  const res = await fetch(`${base}/api/health`, {
    cache: "no-store",
    signal: AbortSignal.timeout(8_000),
  });
  return { ok: res.ok, http: res.status, baseUrl: base };
}
