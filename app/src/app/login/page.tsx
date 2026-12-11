import { env } from "@/lib/env";
import { LoginForm } from "@/components/LoginForm";

export default function LoginPage() {
  const turnstileSiteKey = env("NEXT_PUBLIC_TURNSTILE_SITE_KEY") || env("TURNSTILE_SITE_KEY");
  return <LoginForm turnstileSiteKey={turnstileSiteKey} />;
}
