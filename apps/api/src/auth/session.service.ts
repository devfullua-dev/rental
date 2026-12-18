// Сесії: випадковий токен у httpOnly-cookie, у базі — лише його SHA-256.
// Права перевіряються до будь-якого побічного ефекту.
import { type Access, SESSION_COOKIE, type UserSummary } from "@rental/contracts";
import { type Db, createSession, deleteSession, findSessionUser, findUser } from "@rental/db";
import { Inject, Injectable } from "@nestjs/common";
import { createHash, randomBytes } from "node:crypto";
import type { Request, Response } from "express";
import type { Clock } from "../clock/clock.ts";
import type { ApiConfig } from "../config/env.ts";
import { ProblemException } from "../http/problem.ts";
import { CLOCK, CONFIG, DB } from "../tokens.ts";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export const readCookie = (req: Request, name: string): string | null => {
  for (const part of (req.header("cookie") ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k !== name) continue;
    // Зіпсований cookie (некоректне %-кодування) — це «не увійшов», а не 500 (регресія: URIError).
    try {
      return decodeURIComponent(v.join("="));
    } catch {
      return null;
    }
  }
  return null;
};

/** Співробітник пункту — той самий тип, що приймають потоки пункту. */
import type { Staff } from "@rental/db";
export type { Staff };

@Injectable()
export class SessionService {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(CONFIG) private readonly config: ApiConfig,
  ) {}

  async login(userId: string, res: Response): Promise<UserSummary> {
    const user = await findUser(this.db, userId);
    if (!user) throw new ProblemException("not-found");
    const token = randomBytes(32).toString("base64url");
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + this.config.SESSION_TTL_HOURS * 3_600_000);
    await createSession(this.db, hashToken(token), user.id, now, expiresAt);
    res.cookie(SESSION_COOKIE, token, {
      httpOnly: true, sameSite: "lax", secure: this.config.COOKIE_SECURE, path: "/", expires: expiresAt,
    });
    return user;
  }

  async logout(req: Request, res: Response): Promise<void> {
    const token = readCookie(req, SESSION_COOKIE);
    if (token) await deleteSession(this.db, hashToken(token));
    res.clearCookie(SESSION_COOKIE, { path: "/" });
  }

  async current(req: Request): Promise<UserSummary | null> {
    const token = readCookie(req, SESSION_COOKIE);
    return token ? findSessionUser(this.db, hashToken(token), this.clock.now()) : null;
  }

  /** Перевірка доступу маршруту з реєстру contracts. */
  async require(req: Request, access: Access): Promise<UserSummary | null> {
    if (access === "public") return this.current(req);
    const user = await this.current(req);
    if (!user) throw new ProblemException("unauthenticated");
    if (access === "client" && user.role !== "client") throw new ProblemException("forbidden");
    if (access === "staff" && (user.role !== "staff" || !user.locationId)) throw new ProblemException("forbidden");
    return user;
  }

  async requireClient(req: Request): Promise<UserSummary> {
    return (await this.require(req, "client"))!;
  }

  async requireStaff(req: Request): Promise<Staff> {
    const user = (await this.require(req, "staff"))!;
    return { id: user.id, locationId: user.locationId! };
  }
}
