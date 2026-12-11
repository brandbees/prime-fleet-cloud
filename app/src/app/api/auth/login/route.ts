import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createSession, verifyPassword } from "@/lib/auth";
import { clientIp, rateLimited } from "@/lib/security";
import { verifyTurnstileToken } from "@/lib/turnstile";

export async function POST(req: Request) {
  const ip = clientIp(req);
  const limited =
    (await rateLimited(`auth:login:ip:${ip}`, 8, 60_000)) ||
    (await rateLimited(`auth:login:global`, 40, 60_000));
  if (limited) return limited;

  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
    turnstileToken?: string;
  };

  const turnstile = await verifyTurnstileToken(body.turnstileToken, ip, "login");
  if (!turnstile.ok) {
    return NextResponse.json({ error: turnstile.error }, { status: 403 });
  }

  const email = String(body.email || "")
    .trim()
    .toLowerCase();
  const password = String(body.password || "");
  if (!email || !password) {
    return NextResponse.json({ error: "Email and password required" }, { status: 400 });
  }

  const emailLimit = await rateLimited(`auth:login:email:${email}`, 5, 15 * 60_000);
  if (emailLimit) return emailLimit;

  const user = await prisma.adminUser.findUnique({ where: { email } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    // Uniform message + tiny delay to blunt timing / spray attacks
    await new Promise((r) => setTimeout(r, 250 + Math.floor(Math.random() * 200)));
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }
  await createSession(user.id, user.email);
  return NextResponse.json({ ok: true });
}
