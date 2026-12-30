import { reportError } from "@/lib/reportError";
import NextAuth, { CredentialsSignin } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { cookies } from "next/headers";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import type { NextAuthConfig } from "next-auth";
import { normalizeEmail } from "@/lib/contactEmail";
import { DEVICE_COOKIE, DEVICE_MAX_AGE_S, issueDeviceToken, readDeviceToken, startLoginAttempt } from "@/lib/loginGuard";
import { getClientIp } from "@/lib/rateLimit";
import { isSessionCurrent } from "@/lib/sessionVersion";
import { LoginSchema } from "@/lib/zod";

// Surfaces as `code: "locked"` on the client so the form can explain it
class AccountLockedError extends CredentialsSignin {
  code = "locked";
}

// Hash of a random value nobody knows. Compared when the email has no admin, so
// the answer takes as long as with a wrong password and does not tell them apart
const NOBODY_HASH = "$2b$10$3TpT461bLSifCepJ0CeIa.LjqtdRPfb7bX4VjZnU3H8UYyOuK4IyC";

/** The active admin with that address, whatever capitals it was saved with */
async function findAdmin(email: string) {
  const candidates = await prisma.admin.findMany({
    where: { isActive: true, email: { equals: email, mode: "insensitive" } },
  });
  // The database compares with ILIKE, where "_" and "%" are wildcards
  return candidates.find((admin) => normalizeEmail(admin.email) === email) ?? null;
}

export const authConfig: NextAuthConfig = {
  providers: [
    Credentials({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials, request) {
        // Lowercased by the schema: phones capitalize the first letter
        const parsed = LoginSchema.safeParse(credentials);
        if (!parsed.success) return null;
        const { email, password } = parsed.data;

        const jar = await cookies();
        const attempt = await startLoginAttempt({
          email,
          ip: getClientIp(request),
          deviceId: readDeviceToken(jar.get(DEVICE_COOKIE)?.value, email),
        });
        if (!attempt) {
          console.warn("Admin sign-in refused: too many failed attempts");
          throw new AccountLockedError();
        }

        try {
          // Admin is the only role; there is no client login
          const admin = await findAdmin(email);
          const isPasswordValid = await bcrypt.compare(password, admin?.password ?? NOBODY_HASH);
          if (!admin || !isPasswordValid) return null;

          await attempt.succeeded();
          // This browser keeps its own limit from now on (see lib/loginGuard)
          jar.set(DEVICE_COOKIE, issueDeviceToken(email), {
            httpOnly: true,
            secure: process.env.NODE_ENV === "production",
            sameSite: "strict",
            path: "/api/auth",
            maxAge: DEVICE_MAX_AGE_S,
          });

          // Actualizar último login
          await prisma.admin.update({
            where: { id: admin.id },
            data: { lastLogin: new Date() },
          });

          return {
            id: admin.id,
            email: admin.email,
            name: admin.name,
            role: "ADMIN",
            sessionVersion: admin.sessionVersion,
          };
        } catch (error) {
          reportError("Auth error", error, { tags: { feature: "auth" } });
          return null;
        }
      },
    }),
  ],
  pages: {
    signIn: "/admin/login",
    error: "/admin/login",
  },
  callbacks: {
    async jwt({ token, user }) {
      // Login: the cookie remembers the admin's session version
      if (user) {
        token.id = user.id;
        token.role = user.role;
        token.email = user.email;
        token.sessionVersion = user.sessionVersion ?? 0;
        return token;
      }
      // Every later use: the cookie must still match the database, so signing
      // out (or deactivating the admin) ends it. Returning null clears it.
      if (typeof token.id !== "string") return null;
      const admin = await prisma.admin.findUnique({
        where: { id: token.id },
        select: { isActive: true, sessionVersion: true },
      });
      return isSessionCurrent(token.sessionVersion, admin) ? token : null;
    },
    async session({ session, token }) {
      if (session?.user) {
        session.user.id = token.id as string;
        session.user.role = token.role as string;
        session.user.email = token.email as string;
      }
      return session;
    },
  },
  events: {
    // Runs for the sign-out button and for POST /api/auth/signout alike:
    // every cookie issued so far, on any device, stops being accepted
    async signOut(message) {
      const id = "token" in message ? message.token?.id : undefined;
      if (typeof id !== "string") return;
      await prisma.admin.updateMany({
        where: { id },
        data: { sessionVersion: { increment: 1 } },
      });
    },
  },
  session: {
    strategy: "jwt",
    maxAge: 7 * 24 * 60 * 60, // 7 días sin actividad (NextAuth renueva el JWT al usarlo, updateAge 24 h)
  },
  secret: process.env.NEXTAUTH_SECRET,
};

export const { handlers, signIn, signOut, auth } = NextAuth(authConfig);
