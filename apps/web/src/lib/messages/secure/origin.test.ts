import { expect, test } from "bun:test";

import { matchesDeliveryOrigin } from "./origin";

const accepts = (host: string, origin: string) =>
  matchesDeliveryOrigin(
    new Request("http://localhost:3000/api", {
      headers: { origin, host, "x-forwarded-host": "127.0.0.1:3000" },
    })
  );

test("development delivery binds the real loopback origin to Host, port and protocol", () => {
  for (const host of ["127.0.0.1:3000", "localhost:3000", "10.0.2.2:3000"]) {
    expect(accepts(host, `http://${host}`)).toBe(true);
    expect(accepts(host, `https://${host}`)).toBe(false);
    expect(accepts(host, "http://localhost:3001")).toBe(false);
  }
  expect(accepts("127.0.0.1:3000", "http://localhost:3000")).toBe(false);
  expect(accepts("other.test:3000", "http://other.test:3000")).toBe(false);
  expect(accepts("127.0.0.1:3001", "http://127.0.0.1:3001")).toBe(false);
  expect(accepts("127.0.0.1:3000", "null")).toBe(false);
});
