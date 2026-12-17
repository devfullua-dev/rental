// requestId для кожного запиту до web: передається в API, а звідти — у фонові задачі.
import { REQUEST_ID_HEADER } from "@rental/contracts";
import { type NextRequest, NextResponse } from "next/server";

const VALID_ID = /^[A-Za-z0-9._-]{1,128}$/;

export function proxy(request: NextRequest) {
  const incoming = request.headers.get(REQUEST_ID_HEADER);
  const requestId = incoming && VALID_ID.test(incoming) ? incoming : crypto.randomUUID();
  const headers = new Headers(request.headers);
  headers.set(REQUEST_ID_HEADER, requestId);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
