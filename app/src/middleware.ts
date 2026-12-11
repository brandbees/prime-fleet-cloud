import { NextRequest, NextResponse } from "next/server";

const DEFAULT_LOGIN_PATH = "/pf-console";

function panelLoginPath(): string {
  const raw = (process.env.PANEL_LOGIN_PATH || DEFAULT_LOGIN_PATH).trim();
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

function applySecurityHeaders(res: NextResponse) {
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set(
    "Content-Security-Policy",
    [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://challenges.cloudflare.com",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "connect-src 'self' https: http://127.0.0.1:* http://localhost:*",
      "frame-src https://challenges.cloudflare.com",
      "child-src https://challenges.cloudflare.com",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; ")
  );
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  return res;
}

/**
 * Baseline security headers + obscure login rewrite.
 * /login is hidden; only PANEL_LOGIN_PATH rewrites to the login page.
 */
export function middleware(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const secretLogin = panelLoginPath();

  if (path === "/login" || path.startsWith("/login/")) {
    return applySecurityHeaders(new NextResponse("Not Found", { status: 404 }));
  }

  if (path === secretLogin) {
    const url = req.nextUrl.clone();
    url.pathname = "/login";
    return applySecurityHeaders(NextResponse.rewrite(url));
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
