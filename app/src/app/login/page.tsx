import { env } from "@/lib/env";
import { LoginForm } from "@/components/LoginForm";

/** Must read TURNSTILE_* at request time (Docker runtime env), not bake empty at build. */
export const dynamic = "force-dynamic";

export default function LoginPage() {
  const turnstileSiteKey = env("NEXT_PUBLIC_TURNSTILE_SITE_KEY") || env("TURNSTILE_SITE_KEY");
  return <LoginForm turnstileSiteKey={turnstileSiteKey} />;
}
