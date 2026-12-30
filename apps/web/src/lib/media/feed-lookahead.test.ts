import { expect, test } from "bun:test";

import { Window } from "happy-dom";

import { canWarmMedia, prepareFeedRow } from "./feed-lookahead";

test("lookahead promotes rendered lazy candidates without replacing responsive URLs or revealing hidden media", () => {
  const dom = new Window();
  try {
    const row = dom.document.createElement("div");
    row.innerHTML = `
      <div inert><img loading="lazy" alt="covered"></div>
      <div hidden><img loading="lazy" alt="hidden"></div>
      <img loading="lazy" srcset="/small 320w, /large 800w" sizes="50vw">
      <video preload="none"></video>
      ${'<img loading="lazy">'.repeat(9)}
    `;
    for (const image of row.querySelectorAll("img")) {
      Object.defineProperty(image, "complete", { value: false });
    }
    prepareFeedRow(row as unknown as Element);
    expect(row.querySelectorAll('img[loading="eager"]')).toHaveLength(1);
    expect(
      row.querySelectorAll(
        '[inert] img[loading="lazy"], [hidden] img[loading="lazy"]'
      )
    ).toHaveLength(2);
    expect(row.querySelector("img[srcset]")?.getAttribute("srcset")).toBe(
      "/small 320w, /large 800w"
    );
    row.querySelector("img[srcset]")?.dispatchEvent(new dom.Event("load"));
    expect(row.querySelector("video")?.getAttribute("src")).toBeNull();
  } finally {
    dom.close();
  }
});

test("speculative work respects changing connection estimates", () => {
  expect(canWarmMedia({ effectiveType: "3g" })).toBe(false);
  expect(canWarmMedia({ effectiveType: "4g", saveData: true })).toBe(false);
  expect(canWarmMedia({ rtt: 400 })).toBe(false);
  expect(canWarmMedia({ downlink: 1.4 })).toBe(false);
  expect(canWarmMedia({ effectiveType: "4g", downlink: 10 })).toBe(true);
});

test("lookahead is bounded across rows and releases slots on success or failure", () => {
  const dom = new Window();
  try {
    const rows = Array.from({ length: 4 }, () => {
      const row = dom.document.createElement("div");
      row.innerHTML = '<img loading="lazy" srcset="/small 320w">';
      const image = row.querySelector("img");
      if (!image) {
        throw new Error("Missing preview");
      }
      Object.defineProperty(image, "complete", { value: false });
      return { image, row: row as unknown as Element };
    });
    for (const { row } of rows) {
      prepareFeedRow(row);
    }
    expect(rows.map(({ image }) => image.loading)).toEqual([
      "eager",
      "eager",
      "lazy",
      "lazy",
    ]);
    rows[0]?.image.dispatchEvent(new dom.Event("error"));
    rows[1]?.image.dispatchEvent(new dom.Event("load"));
    for (const { row, image } of rows.slice(2)) {
      prepareFeedRow(row);
      expect(image.loading).toBe("eager");
      image.dispatchEvent(new dom.Event("load"));
    }
  } finally {
    dom.close();
  }
});
