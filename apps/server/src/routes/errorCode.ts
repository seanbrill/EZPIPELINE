/**
 * The `error` code for an answer whose sentence comes from somewhere else (a
 * thrown message, a service's verdict). Routes that know a more exact cause
 * write their own code; this is the fallback from the HTTP status, so a caller
 * can always branch on `error` and a person always reads `message`.
 */
export function errorCode(status: number): string {
  switch (status) {
    case 400: return "bad_request";
    case 401: return "unauthenticated";
    case 403: return "forbidden";
    case 404: return "not_found";
    case 409: return "conflict";
    case 410: return "gone";
    case 413: return "too_large";
    case 429: return "too_many_attempts";
    case 502: return "bad_gateway";
    case 503: return "unavailable";
    default: return status >= 500 ? "server_error" : "bad_request";
  }
}
