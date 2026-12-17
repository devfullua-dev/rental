// Маршрути клієнта: броні, відміна, лист очікування, «мої броні», уведомлення.
import { ROUTES } from "@rental/contracts";
import {
  type Db, acceptOffer, cancelBooking, confirmBooking, createBooking, declineOffer, getCancellationQuote, joinWaitlist,
  loadMyBookings, loadNotifications,
} from "@rental/db";
import { Controller, Get, HttpCode, Inject, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { SessionService } from "../auth/session.service.ts";
import { FlowRunner } from "../flow-runner.service.ts";
import { toInstantInterval } from "../http/local-time.ts";
import { nestPath, output, parseInput } from "../http/route.ts";
import { DB } from "../tokens.ts";

@Controller()
export class ClientController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(SessionService) private readonly sessions: SessionService,
    @Inject(FlowRunner) private readonly flows: FlowRunner,
  ) {}

  @Post(nestPath(ROUTES.createBooking))
  @HttpCode(ROUTES.createBooking.status)
  async create(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    const { body } = parseInput(ROUTES.createBooking, req);
    const interval = await toInstantInterval(this.db, body.locationId, body.interval);
    const { booking } = await this.flows.run(req, (ctx) => createBooking(ctx, user.id, { ...body, interval }));
    return output(ROUTES.createBooking, { booking });
  }

  @Post(nestPath(ROUTES.confirmBooking))
  @HttpCode(ROUTES.confirmBooking.status)
  async confirm(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    const { body } = parseInput(ROUTES.confirmBooking, req);
    const { booking } = await this.flows.run(req, (ctx) => confirmBooking(ctx, user.id, body.bookingId));
    return output(ROUTES.confirmBooking, { booking });
  }

  @Get(nestPath(ROUTES.cancellationQuote))
  async cancellationQuote(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    const { params } = parseInput(ROUTES.cancellationQuote, req);
    return output(ROUTES.cancellationQuote, await getCancellationQuote(this.flows.context(req), user.id, params.id));
  }

  @Post(nestPath(ROUTES.cancelBooking))
  @HttpCode(ROUTES.cancelBooking.status)
  async cancel(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    const { body } = parseInput(ROUTES.cancelBooking, req);
    const { booking } = await this.flows.run(req, (ctx) => cancelBooking(ctx, user.id, body.bookingId));
    return output(ROUTES.cancelBooking, { booking });
  }

  @Get(nestPath(ROUTES.myBookings))
  async mine(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    return output(ROUTES.myBookings, await loadMyBookings(this.db, user.id, this.flows.context(req).now));
  }

  @Post(nestPath(ROUTES.joinWaitlist))
  @HttpCode(ROUTES.joinWaitlist.status)
  async join(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    const { body } = parseInput(ROUTES.joinWaitlist, req);
    const interval = await toInstantInterval(this.db, body.locationId, body.interval);
    const { entry } = await this.flows.run(req, (ctx) => joinWaitlist(ctx, user.id, { ...body, interval }));
    return output(ROUTES.joinWaitlist, { entry });
  }

  @Post(nestPath(ROUTES.acceptOffer))
  @HttpCode(ROUTES.acceptOffer.status)
  async accept(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    const { body } = parseInput(ROUTES.acceptOffer, req);
    const { booking } = await this.flows.run(req, (ctx) => acceptOffer(ctx, user.id, body));
    return output(ROUTES.acceptOffer, { booking });
  }

  @Post(nestPath(ROUTES.declineOffer))
  @HttpCode(ROUTES.declineOffer.status)
  async decline(@Req() req: Request) {
    const user = await this.sessions.requireClient(req);
    const { body } = parseInput(ROUTES.declineOffer, req);
    const { entry } = await this.flows.run(req, (ctx) => declineOffer(ctx, user.id, body));
    return output(ROUTES.declineOffer, { entry });
  }

  @Get(nestPath(ROUTES.notifications))
  async notifications(@Req() req: Request) {
    const user = (await this.sessions.require(req, ROUTES.notifications.access))!;
    return output(ROUTES.notifications, { items: await loadNotifications(this.db, user.id) });
  }
}
