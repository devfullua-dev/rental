// Маршрути співробітника пункту. Пункт береться із сесії, а не з запиту.
import { ROUTES } from "@rental/contracts";
import { type Db, fineBooking, issueBooking, loadDeskToday, loadSchedule, receiveBooking, sendToRepair } from "@rental/db";
import { Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { SessionService } from "../auth/session.service.ts";
import type { Clock } from "../clock/clock.ts";
import { FlowRunner } from "../flow-runner.service.ts";
import { nestPath, output, parseInput } from "../http/route.ts";
import { CLOCK, DB } from "../tokens.ts";

@Controller()
export class DeskController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(FlowRunner) private readonly flows: FlowRunner,
  ) {}

  @Get(nestPath(ROUTES.deskToday))
  async today(@Req() req: Request) {
    const staff = await this.sessions.requireStaff(req);
    return output(ROUTES.deskToday, await loadDeskToday(this.db, staff.locationId, this.clock.now()));
  }

  @Post(nestPath(ROUTES.issue))
  @HttpCode(ROUTES.issue.status)
  async issue(@Req() req: Request) {
    const staff = await this.sessions.requireStaff(req);
    const { body } = parseInput(ROUTES.issue, req);
    const { booking } = await this.flows.run(req, (ctx) => issueBooking(ctx, staff, body.bookingId));
    return output(ROUTES.issue, { booking });
  }

  @Post(nestPath(ROUTES.receive))
  @HttpCode(ROUTES.receive.status)
  async receive(@Req() req: Request) {
    const staff = await this.sessions.requireStaff(req);
    const { body } = parseInput(ROUTES.receive, req);
    const { booking, settlement } = await this.flows.run(req, (ctx) => receiveBooking(ctx, staff, body.bookingId));
    return output(ROUTES.receive, { booking, settlement });
  }

  @Post(nestPath(ROUTES.fine))
  @HttpCode(ROUTES.fine.status)
  async fine(@Req() req: Request) {
    const staff = await this.sessions.requireStaff(req);
    const { body } = parseInput(ROUTES.fine, req);
    const { booking } = await this.flows.run(req, (ctx) => fineBooking(ctx, staff, body));
    return output(ROUTES.fine, { booking });
  }

  @Post(nestPath(ROUTES.repair))
  @HttpCode(ROUTES.repair.status)
  async repair(@Req() req: Request) {
    const staff = await this.sessions.requireStaff(req);
    const { body } = parseInput(ROUTES.repair, req);
    const { effects: _effects, ...result } = await this.flows.run(req, (ctx) => sendToRepair(ctx, staff, body.unitId));
    return output(ROUTES.repair, result);
  }

  @Get(nestPath(ROUTES.schedule))
  async schedule(@Req() req: Request) {
    const staff = await this.sessions.requireStaff(req);
    const { query } = parseInput(ROUTES.schedule, req);
    return output(ROUTES.schedule, await loadSchedule(this.db, staff.locationId, query.from, query.days));
  }
}
