import { expect, mock, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

mock.module("react-native", () => ({
  View: ({ style }: { style: { height: number; backgroundColor: string } }) => (
    <hr data-height={style.height} data-color={style.backgroundColor} />
  ),
}));

const { FeedDivider } = await import("./feed-divider");

test("standalone stories and thread ends use the same full-height divider", () => {
  const html = renderToStaticMarkup(
    <>
      <FeedDivider color="#aaa" />
      <FeedDivider color="#aaa" continuesThread />
      <FeedDivider color="#aaa" continuesThread={false} />
    </>
  );
  expect(html.match(/data-height="1" data-color="#aaa"/g)).toHaveLength(2);
  expect(
    renderToStaticMarkup(<FeedDivider color="#eee" continuesThread />)
  ).toBe("");
});
