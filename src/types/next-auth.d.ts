import "next-auth";
import { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface User {
    id: string;
    role?: string;
    email: string;
    /** Admin.sessionVersion at login (see lib/sessionVersion) */
    sessionVersion?: number;
  }

  interface Session {
    user: {
      id: string;
      role?: string;
      email?: string;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    role?: string;
    email?: string;
    /** Admin.sessionVersion when this cookie was issued */
    sessionVersion?: number;
  }
}
