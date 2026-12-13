// A timer on the server retains the request's async context after rendering.
// Infinity lets the request-scoped QueryClient and its queries die together.
export function browserGcTime(milliseconds: number) {
  return typeof window === "undefined"
    ? Number.POSITIVE_INFINITY
    : milliseconds;
}
