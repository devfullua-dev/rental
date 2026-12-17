// Liveness web для healthcheck контейнера: процес Next живий і відповідає. API не викликається —
// стан API перевіряє власний healthcheck api; web без API показує явну помилку service-unavailable.
export const GET = (): Response => Response.json({ status: "ok" }, { headers: { "cache-control": "no-store" } });
