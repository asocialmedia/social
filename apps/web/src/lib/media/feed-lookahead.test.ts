import { expect, test } from "bun:test";

import { Window } from "happy-dom";

import { prepareFeedRow } from "./feed-lookahead";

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
    expect(row.querySelectorAll('img[loading="eager"]')).toHaveLength(6);
    expect(
      row.querySelectorAll(
        '[inert] img[loading="lazy"], [hidden] img[loading="lazy"]'
      )
    ).toHaveLength(2);
    expect(row.querySelector("img[srcset]")?.getAttribute("srcset")).toBe(
      "/small 320w, /large 800w"
    );
    expect(row.querySelector("video")?.getAttribute("src")).toBeNull();
  } finally {
    dom.close();
  }
});
