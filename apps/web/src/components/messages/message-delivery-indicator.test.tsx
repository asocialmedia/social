import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import { MessageDeliveryIndicator } from "./message-delivery-indicator";

test("read and delivered use two checks and local pending states take precedence", () => {
  for (const receipt of ["sent", "delivered", "read"] as const) {
    const html = renderToStaticMarkup(
      <MessageDeliveryIndicator state={undefined} receipt={receipt} />
    );
    expect(html).toContain(`aria-label="Message ${receipt}"`);
    expect(html.includes("lucide-check-check")).toBe(receipt !== "sent");
    expect(html.includes("text-sky-400")).toBe(receipt === "read");
  }
  for (const state of ["sending", "failed", "acknowledged"] as const) {
    const html = renderToStaticMarkup(
      <MessageDeliveryIndicator state={state} receipt="read" />
    );
    expect(html).not.toContain("lucide-check-check");
  }
});
