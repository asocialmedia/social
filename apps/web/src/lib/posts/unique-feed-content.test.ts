import { expect, test } from "bun:test";

import { uniqueFeedContent, spaceRepeatedPrompts } from "./unique-feed-content";

test("syndicated text copies cannot refill later pages while short captions and different quoted discussions survive", () => {
  const text =
    "A detailed TypeScript compiler release explains inference improvements and server component integration.";
  const ranked = [
    { id: "best", text, thread: "" },
    { id: "copy", text: text.toUpperCase().replaceAll(" ", "  "), thread: "" },
    { id: "other-thread", text, thread: "different-quote" },
    { id: "photo-one", text: "New work", thread: "" },
    { id: "photo-two", text: "New work", thread: "" },
  ];
  expect(
    uniqueFeedContent(
      ranked,
      (item) => item.text,
      (item) => item.thread
    ).map((item) => item.id)
  ).toEqual(["best", "other-thread", "photo-one", "photo-two"]);
});

test("different answers to the same prompt remain reachable across different quotes", () => {
  const items = [
    { quote: "one", text: "Diminish an anime\nFullmetal Chemist" },
    { quote: "two", text: "diminish an anime!\nRegular O" },
    { quote: "three", text: "Diminish an anime:\nStationary Suit Gundam" },
    { quote: "", text: "New work\nA garden" },
    { quote: "", text: "New work\nA portrait" },
  ];
  expect(
    uniqueFeedContent(
      items,
      (item) => item.text,
      (item) => item.quote
    )
  ).toEqual(items);
  expect(spaceRepeatedPrompts(items, (item) => item.text)).toEqual([
    items[0],
    items[3],
    items[4],
    items[1],
    items[2],
  ]);
});

test("ordinary shared headings preserve different posts and quoted discussions", () => {
  const posts = [
    { quote: "one", text: "Today in the garden\nFirst tomatoes!" },
    { quote: "two", text: "Today in the garden\nBuilt a new pond" },
  ];
  expect(
    uniqueFeedContent(
      posts,
      (post) => post.text,
      (post) => post.quote
    )
  ).toEqual(posts);
});

test("a rejected substantial copy cannot reserve a meme prompt", () => {
  const body =
    "creative examples of classic animation characters and wonderful stories from the latest series and movies";
  const posts = [
    { text: `Diminish an anime ${body}` },
    { text: `Diminish an anime\n${body}` },
    { text: "Diminish an anime\nStationary Suit Gundam" },
  ];
  expect(uniqueFeedContent(posts, (post) => post.text)).toEqual([
    posts[0],
    posts[2],
  ]);
});

test("reordered claims, different prices, negation and case-sensitive links survive", () => {
  const base =
    "This report on new city transport options for the coming tax year says that";
  const items = [
    `${base} tickets cost 12`,
    `${base} tickets cost 13`,
    `${base} tickets do not cost 12`,
    `${base} Alice defeated Bob`,
    `${base} Bob defeated Alice`,
    `${base} https://example.org/AA`,
    `${base} https://example.org/aa`,
  ];
  expect(uniqueFeedContent(items, (item) => item)).toEqual(items);
});
test("spacing works for unseen prompts without mutating source order", () => {
  const answers = ["One", "Two", "Three"].map(
    (answer) => `Name your favorite record!\n${answer}`
  );
  const input = [...answers, "A different post"];
  expect(spaceRepeatedPrompts(input, (item) => item)).toEqual([
    answers[0],
    "A different post",
    answers[1],
    answers[2],
  ]);
  expect(input[1]).toBe(answers[1]);
});
