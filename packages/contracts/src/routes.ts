// Реєстр маршрутів API: єдине джерело для валідації в api, клієнта у web і OpenAPI.
import type { z } from "zod";
import { HealthResponse, LoginRequest, SessionResponse, UserListResponse } from "./auth.ts";
import { AvailabilityQuery, AvailabilityResponse, CatalogQuery, CatalogResponse, ModelDetail, ModelIdParams } from "./catalog.ts";
import { BookingActionRequest, BookingIdParams, BookingResponse, CancellationQuote, CreateBookingRequest } from "./booking.ts";
import { DeskTodayResponse, FineRequest, IssueRequest, RepairRequest, RepairResponse, ReturnRequest, ReturnResponse, ScheduleQuery, ScheduleResponse } from "./desk.ts";
import type { ProblemSlug } from "./errors.ts";
import { NotificationsResponse } from "./notifications.ts";
import { Quote, QuoteRequest } from "./quote.ts";
import { JoinWaitlistRequest, MyBookingsResponse, OfferDecisionRequest, WaitlistEntryResponse } from "./waitlist.ts";

export type Access = "public" | "client" | "staff" | "authenticated";

export interface RouteDef {
  method: "get" | "post";
  path: string;
  summary: string;
  access: Access;
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  status: 200 | 201 | 204;
  response: z.ZodType | null;
  errors: readonly ProblemSlug[];
}


const V = "validation-failed" as const;
const AUTH = ["unauthenticated", "forbidden"] as const;

export const ROUTES = {
  health: { method: "get", path: "/health", summary: "Готовність", access: "public", status: 200, response: HealthResponse, errors: ["service-unavailable"] },
  listUsers: { method: "get", path: "/auth/users", summary: "Користувачі сиду для входу", access: "public", status: 200, response: UserListResponse, errors: [] },
  login: { method: "post", path: "/auth/session", summary: "Вхід", access: "public", body: LoginRequest, status: 200, response: SessionResponse, errors: [V, "not-found"] },
  getSession: { method: "get", path: "/auth/session", summary: "Поточна сесія", access: "authenticated", status: 200, response: SessionResponse, errors: ["unauthenticated"] },
  logout: { method: "post", path: "/auth/logout", summary: "Вихід", access: "public", status: 204, response: null, errors: [] },
  catalog: { method: "get", path: "/catalog", summary: "Каталог", access: "public", query: CatalogQuery, status: 200, response: CatalogResponse, errors: [V] },
  getModel: { method: "get", path: "/models/{id}", summary: "Модель", access: "public", params: ModelIdParams, status: 200, response: ModelDetail, errors: [V, "not-found"] },
  getAvailability: { method: "get", path: "/models/{id}/availability", summary: "Календар доступності на 60 днів", access: "public", params: ModelIdParams, query: AvailabilityQuery, status: 200, response: AvailabilityResponse, errors: [V, "not-found"] },
  quote: { method: "post", path: "/quotes", summary: "Розрахунок ціни", access: "public", body: QuoteRequest, status: 200, response: Quote, errors: [V, "not-found"] },
  createBooking: { method: "post", path: "/bookings", summary: "Створити бронь", access: "client", body: CreateBookingRequest, status: 201, response: BookingResponse, errors: [V, ...AUTH, "not-found", "unit-unavailable", "booking-in-past", "idempotency-conflict"] },
  confirmBooking: { method: "post", path: "/bookings/confirm", summary: "Підтвердити бронь", access: "client", body: BookingActionRequest, status: 200, response: BookingResponse, errors: [V, ...AUTH, "not-found", "invalid-transition"] },
  cancellationQuote: { method: "get", path: "/bookings/{id}/cancellation-quote", summary: "Розрахунок утримання при відміні", access: "client", params: BookingIdParams, status: 200, response: CancellationQuote, errors: [V, ...AUTH, "not-found", "invalid-transition"] },
  cancelBooking: { method: "post", path: "/bookings/cancel", summary: "Відмінити бронь", access: "client", body: BookingActionRequest, status: 200, response: BookingResponse, errors: [V, ...AUTH, "not-found", "invalid-transition"] },
  myBookings: { method: "get", path: "/me/bookings", summary: "Мої броні та пропозиції", access: "client", status: 200, response: MyBookingsResponse, errors: [...AUTH] },
  joinWaitlist: { method: "post", path: "/waitlist", summary: "Стати в лист очікування", access: "client", body: JoinWaitlistRequest, status: 201, response: WaitlistEntryResponse, errors: [V, ...AUTH, "not-found", "already-on-waitlist", "booking-in-past", "idempotency-conflict"] },
  acceptOffer: { method: "post", path: "/waitlist/offers/accept", summary: "Прийняти пропозицію", access: "client", body: OfferDecisionRequest, status: 201, response: BookingResponse, errors: [V, ...AUTH, "not-found", "offer-expired", "unit-unavailable"] },
  declineOffer: { method: "post", path: "/waitlist/offers/decline", summary: "Відхилити пропозицію", access: "client", body: OfferDecisionRequest, status: 200, response: WaitlistEntryResponse, errors: [V, ...AUTH, "not-found", "offer-expired"] },
  deskToday: { method: "get", path: "/desk/today", summary: "Видачі й повернення на сьогодні", access: "staff", status: 200, response: DeskTodayResponse, errors: [...AUTH] },
  issue: { method: "post", path: "/desk/issue", summary: "Видати", access: "staff", body: IssueRequest, status: 200, response: BookingResponse, errors: [V, ...AUTH, "not-found", "invalid-transition"] },
  receive: { method: "post", path: "/desk/return", summary: "Прийняти", access: "staff", body: ReturnRequest, status: 200, response: ReturnResponse, errors: [V, ...AUTH, "not-found", "invalid-transition"] },
  fine: { method: "post", path: "/desk/fines", summary: "Виписати штраф", access: "staff", body: FineRequest, status: 200, response: BookingResponse, errors: [V, ...AUTH, "not-found", "invalid-transition", "idempotency-conflict"] },
  repair: { method: "post", path: "/desk/repairs", summary: "Відправити одиницю в ремонт", access: "staff", body: RepairRequest, status: 200, response: RepairResponse, errors: [V, ...AUTH, "not-found", "unit-in-repair"] },
  schedule: { method: "get", path: "/desk/schedule", summary: "Розклад одиниць по днях", access: "staff", query: ScheduleQuery, status: 200, response: ScheduleResponse, errors: [V, ...AUTH] },
  notifications: { method: "get", path: "/notifications", summary: "Журнал уведомлень", access: "authenticated", status: 200, response: NotificationsResponse, errors: [...AUTH] },
} as const satisfies Record<string, RouteDef>;

export type RouteId = keyof typeof ROUTES;
