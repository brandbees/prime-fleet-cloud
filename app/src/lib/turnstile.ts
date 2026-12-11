import { env } from "./env";
import { isProduction } from "./security";

const SITEVERIFY = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export function turnstileSiteKey(): string {
  return env("NEXT_PUBLIC_TURNSTILE_SITE_KEY") || env("TURNSTILE_SITE_KEY");
}

export function turnstileConfigured(): boolean {
  return Boolean(env("TURNSTILE_SECRET") && env("TURNSTILE_HOSTNAMES") && turnstileSiteKey());
}

/** Production must have Turnstile; local may skip when keys unset. */
export function turnstileRequired(): boolean {
  if (turnstileConfigured()) return true;
  return isProduction();
}

export async function verifyTurnstileToken(
  token: unknown,
  remoteip: string,
  expectedAction: string
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!turnstileRequired()) {
    return { ok: true };
  }

  const secret = env("TURNSTILE_SECRET");
  const expectedHostnames = new Set(
    env("TURNSTILE_HOSTNAMES")
      .split(",")
      .map((h) => h.trim().toLowerCase())
      .filter(Boolean)
  );

  if (!secret || expectedHostnames.size === 0) {
    return { ok: false, error: "Login protection misconfigured" };
  }

  if (typeof token !== "string" || token.length === 0 || token.length > 2048) {
    return { ok: false, error: "Complete the security check" };
  }

  let result: {
    success?: boolean;
    action?: string;
    hostname?: string;
  };
  try {
    const body = new URLSearchParams({
      secret,
      response: token,
    });
    if (remoteip && remoteip !== "unknown") {
      body.set("remoteip", remoteip);
    }
    const r = await fetch(SITEVERIFY, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(10_000),
      body,
    });
    if (!r.ok) {
      return { ok: false, error: "Security check failed" };
    }
    result = (await r.json()) as typeof result;
  } catch {
    return { ok: false, error: "Security check failed" };
  }

  const hostname = String(result.hostname || "").toLowerCase();
  if (
    result.success !== true ||
    result.action !== expectedAction ||
    !expectedHostnames.has(hostname)
  ) {
    return { ok: false, error: "Security check failed" };
  }

  return { ok: true };
}
