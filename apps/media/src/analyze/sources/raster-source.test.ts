import { expect, test } from "bun:test";

import { rasterSourceFailure } from "./raster-source";

test("source diagnostics retain safe codes and status without private keys, paths or credentials", () => {
  expect(
    rasterSourceFailure(
      {
        code: "AccessDenied",
        message: "secret object key and credential",
        status: 403,
        url: "https://private",
      },
      2,
      "download"
    )
  ).toEqual({
    candidate: 2,
    code: "AccessDenied",
    phase: "download",
    status: 403,
  });
  expect(
    rasterSourceFailure({ code: "private-key", status: 200 }, 0, "prepare")
  ).toEqual({ candidate: 0, code: "unclassified", phase: "prepare" });
});
