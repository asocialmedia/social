import { expect, test } from "bun:test";

import { renderToStaticMarkup } from "react-dom/server";

import CommunityChatMessageActions from "./community-chat-message-actions";

const noop = () => {};
function actions(canSend: boolean) {
  return renderToStaticMarkup(
    <CommunityChatMessageActions
      canSend={canSend}
      canManage={false}
      isOwn={false}
      onBlocked={noop}
      onCopyLink={noop}
      onDelete={noop}
      onEdit={noop}
      onPin={noop}
      onReact={noop}
      onReply={noop}
      pinned={false}
    />
  );
}
test("read-only chat keeps More actions without quick reactions or reply", () => {
  const markup = actions(false);
  expect(markup).toContain('aria-label="More message actions"');
  expect(markup).not.toContain('aria-label="React ');
  expect(markup).not.toContain('aria-label="Reply"');
});
test("chat shortcuts have accessible reaction and reply labels", () => {
  const markup = actions(true);
  expect(markup.match(/aria-label="React /g)).toHaveLength(3);
  expect(markup).toContain('aria-label="Reply"');
});
