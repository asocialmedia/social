import { expect, test } from "bun:test";

import { authorProfileRoute } from "./author-profile-route";
import { parseProfileHeader } from "./profile-api";

test("local post and Eddie authors keep dotted usernames on the ASM route", () => {
  expect(authorProfileRoute("asm.test")).toEqual({
    pathname: "/users/[username]",
    params: { username: "asm.test" },
  });
});

test("external profiles use the stable actor, even for handles that resemble usernames", () => {
  for (const actor of ["did:plc:alice", "https://social.example/users/alice"]) {
    expect(authorProfileRoute("alice", actor)).toEqual({
      pathname: "/external-profile",
      params: { actor },
    });
  }
});

test("the username response provides both viewer follow state and the total", () => {
  for (const following of [true, false]) {
    const profile = parseProfileHeader({
      id: "alice",
      username: "alice",
      followers: following ? [{ followerId: "viewer" }] : [],
      _count: { followers: 45 },
    });
    expect(profile?.isFollowing).toBe(following);
    expect(profile?._count.followers).toBe(45);
  }
});
