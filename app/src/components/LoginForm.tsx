"use client";

import Script from "next/script";
import { FormEvent, useRef, useState } from "react";
import { useRouter } from "next/navigation";

type TurnstileWidgetId = string;
type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      action: string;
      callback: (token: string) => void;
      "expired-callback"?: () => void;
      "error-callback"?: () => void;
    }
  ) => TurnstileWidgetId;
  reset: (widgetId: TurnstileWidgetId) => void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export function LoginForm({ turnstileSiteKey }: { turnstileSiteKey: string }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [token, setToken] = useState("");
  const turnstileContainer = useRef<HTMLDivElement>(null);
  const widgetId = useRef<TurnstileWidgetId | null>(null);
  const sitekey = turnstileSiteKey.trim();

  function renderTurnstile() {
    if (!sitekey || !turnstileContainer.current || !window.turnstile) return;
    if (widgetId.current !== null) return;
    widgetId.current = window.turnstile.render(turnstileContainer.current, {
      sitekey,
      action: "login",
      callback: setToken,
      "expired-callback": () => setToken(""),
      "error-callback": () => setToken(""),
    });
  }

  function resetTurnstile() {
    if (widgetId.current !== null && window.turnstile) {
      window.turnstile.reset(widgetId.current);
    }
    setToken("");
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (sitekey && !token) {
      setError("Complete the security check");
      return;
    }
    setBusy(true);
    setError("");
    const fd = new FormData(e.currentTarget);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: fd.get("email"),
          password: fd.get("password"),
          turnstileToken: token || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || "Login failed");
        resetTurnstile();
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Login failed");
      resetTurnstile();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      {sitekey ? (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="afterInteractive"
          onReady={renderTurnstile}
        />
      ) : null}
      <div className="card login-card">
        <h1>Prime Fleet Cloud</h1>
        <p className="muted">Licenses + hosted WhatsApp gateway. Sign in to manage.</p>
        <form onSubmit={onSubmit} style={{ marginTop: 18 }}>
          <div className="field">
            <label htmlFor="email">Email</label>
            <input id="email" name="email" type="email" required autoComplete="username" />
          </div>
          <div className="field">
            <label htmlFor="password">Password</label>
            <input id="password" name="password" type="password" required autoComplete="current-password" />
          </div>
          {sitekey ? <div ref={turnstileContainer} style={{ margin: "12px 0" }} /> : null}
          {error ? <p style={{ color: "var(--danger)" }}>{error}</p> : null}
          <button className="btn btn-primary" type="submit" disabled={busy || (Boolean(sitekey) && !token)}>
            {busy ? "Signing in…" : "Sign in"}
          </button>
        </form>
      </div>
    </div>
  );
}
