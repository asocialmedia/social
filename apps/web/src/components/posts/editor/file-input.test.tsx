import { expect, test } from "bun:test";

import { Window } from "happy-dom";
import { renderToStaticMarkup } from "react-dom/server";

import { MobileMediaInput } from "./file-input";

test("only the camera requests capture and a Gust cannot select stills or multiple videos", async () => {
  const dom = new Window();
  try {
    const render = (videoOnly: boolean) => {
      dom.document.body.innerHTML = renderToStaticMarkup(
        <MobileMediaInput
          disabled={false}
          onFilesSelected={() => {}}
          videoOnly={videoOnly}
        />
      );
      return [...dom.document.querySelectorAll("input")].map((input) => [
        input.getAttribute("aria-label"),
        input.getAttribute("accept"),
        input.getAttribute("capture"),
        input.hasAttribute("multiple"),
      ]);
    };
    expect(render(false)).toEqual([
      ["Camera", "image/*", "environment", false],
      ["Image", "image/*", null, true],
      ["Video", "video/*", null, true],
    ]);
    expect(render(true)).toEqual([
      ["Camera", "video/*", "environment", false],
      ["Video", "video/*", null, false],
    ]);
  } finally {
    await dom.happyDOM.close();
  }
});
