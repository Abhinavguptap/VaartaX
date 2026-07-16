import { getVaartaXUser } from "@/app/auth";

export type Actor = {
  email: string;
  displayName: string;
};

export async function getActor(): Promise<Actor | null> {
  const user = await getVaartaXUser();
  if (user) return { email: user.email, displayName: user.displayName };

  if (process.env.NODE_ENV !== "production") {
    return { email: "preview@vaartax.local", displayName: "Local preview" };
  }

  return null;
}

export async function requireActor(): Promise<Actor> {
  const actor = await getActor();
  if (!actor) throw new UnauthorizedError();
  return actor;
}

export class UnauthorizedError extends Error {
  status = 401;

  constructor() {
    super("Sign in to continue");
  }
}
