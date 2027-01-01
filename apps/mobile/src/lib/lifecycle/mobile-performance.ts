// Trace only event names, mode and numeric measurements. Do not log route
// parameters, account identifiers, post IDs, image URLs or text.
export const traceMobile = process.env.EXPO_PUBLIC_MOBILE_TRACE === "1";
export function mobileMark(
  event: string,
  data: Record<string, string | number | boolean> = {}
) {
  if (traceMobile) {
    console.info(
      "ASM_PERF",
      JSON.stringify({ event, at: Math.round(performance.now()), ...data })
    );
  }
}

export function deliveryDuration(start: number, drawn: number) {
  const duration = Math.round(drawn - start);
  return duration > 0 && duration <= 60_000 ? duration : null;
}

mobileMark("js.entry");
