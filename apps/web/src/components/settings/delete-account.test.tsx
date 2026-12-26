import { expect, test } from "bun:test";

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";

import { DeleteAccount } from "./delete-account";

test("account deletion opens with a warning and only a review action", () => {
  const client = new QueryClient();
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <DeleteAccount username="example" />
    </QueryClientProvider>
  );
  expect(html).toContain("This can’t be undone.");
  expect(html).toContain("archive key on this browser");
  expect(html).toContain("Review account deletion");
  expect(html).not.toContain("Permanently delete account");
  expect(html).not.toContain("DELETE MY ACCOUNT");
  client.clear();
});
