// Публічні маршрути: здоров'я, користувачі для входу, сесія, каталог, модель, ціна.
import { ROUTES } from "@rental/contracts";
import { type Db, buildCatalog, listUsers, loadAvailability, loadLocation, loadQuote, pingDb } from "@rental/db";
import { localDateOf } from "@rental/domain";
import { Controller, Get, HttpCode, Inject, Post, Req, Res } from "@nestjs/common";
import type { Request, Response } from "express";
import { SessionService } from "../auth/session.service.ts";
import { CatalogCache } from "../catalog-cache.service.ts";
import { ProblemException } from "../http/problem.ts";
import { toInstantInterval } from "../http/local-time.ts";
import { nestPath, output, parseInput } from "../http/route.ts";
import type { Clock } from "../clock/clock.ts";
import { CLOCK, DB, REDIS } from "../tokens.ts";

@Controller()
export class PublicController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(REDIS) private readonly redis: { status: string },
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(CatalogCache) private readonly cache: CatalogCache,
  ) {}

  @Get(nestPath(ROUTES.health))
  async health() {
    try {
      await pingDb(this.db);
    } catch {
      throw new ProblemException("service-unavailable");
    }
    return output(ROUTES.health, { status: "ok", redis: this.redis.status === "ready" ? "up" : "down" });
  }

  @Get(nestPath(ROUTES.listUsers))
  async users() {
    return output(ROUTES.listUsers, { users: await listUsers(this.db) });
  }

  @Post(nestPath(ROUTES.login))
  @HttpCode(ROUTES.login.status)
  async login(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const { body } = parseInput(ROUTES.login, req);
    return output(ROUTES.login, { user: await this.sessions.login(body.userId, res) });
  }

  @Get(nestPath(ROUTES.getSession))
  async session(@Req() req: Request) {
    const user = await this.sessions.require(req, ROUTES.getSession.access);
    return output(ROUTES.getSession, { user: user! });
  }

  @Post(nestPath(ROUTES.logout))
  @HttpCode(ROUTES.logout.status)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    await this.sessions.logout(req, res);
  }

  @Get(nestPath(ROUTES.catalog))
  async catalog(@Req() req: Request) {
    const { query } = parseInput(ROUTES.catalog, req);
    return output(ROUTES.catalog, await buildCatalog(this.db, await this.cache.base(), query));
  }

  @Get(nestPath(ROUTES.getModel))
  async model(@Req() req: Request) {
    const { params } = parseInput(ROUTES.getModel, req);
    return output(ROUTES.getModel, await this.cache.model(params.id));
  }

  @Get(nestPath(ROUTES.getAvailability))
  async availability(@Req() req: Request) {
    const { params, query } = parseInput(ROUTES.getAvailability, req);
    const from = query.from ?? localDateOf(this.clock.now(), (await loadLocation(this.db, query.locationId)).timeZone);
    return output(ROUTES.getAvailability, await loadAvailability(this.db, params.id, query.locationId, from));
  }

  @Post(nestPath(ROUTES.quote))
  @HttpCode(ROUTES.quote.status)
  async quote(@Req() req: Request) {
    const { body } = parseInput(ROUTES.quote, req);
    const interval = await toInstantInterval(this.db, body.locationId, body.interval);
    return output(ROUTES.quote, await loadQuote(this.db, { ...body, interval }));
  }
}
