import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { panelLoginPath } from "@/lib/login-path";
import { Shell } from "@/components/Shell";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session) redirect(panelLoginPath());
  return (
    <Shell email={session.email} loginPath={panelLoginPath()}>
      {children}
    </Shell>
  );
}
