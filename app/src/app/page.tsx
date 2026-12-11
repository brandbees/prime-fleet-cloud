import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { panelLoginPath } from "@/lib/login-path";

export default async function Home() {
  const session = await getSession();
  redirect(session ? "/dashboard" : panelLoginPath());
}
