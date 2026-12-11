import { env } from "./env";

const DEFAULT_LOGIN_PATH = "/pf-console";

/**
 * Obscure admin login URL (not /login).
 * Set PANEL_LOGIN_PATH in env (e.g. /ops-a7f3x9). Must start with /.
 */
export function panelLoginPath(): string {
  const raw = env("PANEL_LOGIN_PATH", DEFAULT_LOGIN_PATH).trim();
  let path = raw.startsWith("/") ? raw : `/${raw}`;
  path = path.replace(/\/{2,}/g, "/").replace(/\/+$/, "") || DEFAULT_LOGIN_PATH;

  if (
    path === "/" ||
    path === "/login" ||
    path.startsWith("/api") ||
    path.startsWith("/_next") ||
    path.startsWith("/dashboard") ||
    path.includes("..")
  ) {
    return DEFAULT_LOGIN_PATH;
  }

  return path;
}
