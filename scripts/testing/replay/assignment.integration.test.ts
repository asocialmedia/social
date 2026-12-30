import { afterAll, expect, test } from "bun:test";

import {
  attributeFeedPage,
  closePrisma,
  getPostDataQuery,
  mapPostData,
  prisma,
  rankingAssignment,
  redis,
  resolveRankingContext,
} from "@asm/db";

if (process.env.ASM_TEST_CONTAINERS !== "1") {
  throw new Error("Use the disposable integration runner");
}
const readers = Array.from(
  { length: 8192 },
  (_, index) => "synthetic-assignment-" + index
);
const assignment = (id: string) => rankingAssignment(id, 50);
afterAll(async () => {
  redis.disconnect();
  await closePrisma();
});

test("A/A uses the same sticky allocation in either processing order", () => {
  const assignments = new Map(readers.map((id) => [id, assignment(id)]));
  const repeated = readers
    .toReversed()
    .map((id) => [id, assignment(id)] as const);
  const unstable = repeated.filter(
    ([id, value]) => assignments.get(id)?.variant !== value.variant
  );
  expect(unstable.length).toBe(0);
  const control = repeated.filter(
    ([, value]) => value.variant === "control"
  ).length;
  const other = readers.length - control;
  const statistic = (control - other) ** 2 / readers.length;
  expect(statistic).toBeLessThan(10.828);
  console.info(
    JSON.stringify({
      event: "synthetic.assignment",
      control,
      other,
      statistic,
      unstable: unstable.length,
    })
  );
});

test("identical control slates expose only their recipient and reveal injected loss", async () => {
  const previous = process.env.RECOMMENDATION_EXPERIMENT_PERCENT;
  const author = crypto.randomUUID();
  const sample = readers.slice(0, 128);
  const keys: string[] = [];
  try {
    process.env.RECOMMENDATION_EXPERIMENT_PERCENT = "50";
    await prisma.orm.public.Users.create({
      id: author,
      username: author,
      displayName: "Assignment fixture",
      email: author + "@example.test",
    });
    const post = await prisma.orm.public.Posts.create({
      userId: author,
      content: "Synthetic test entry",
    });
    const rows = await getPostDataQuery(prisma.orm, author)
      .where((row) => row.id.eq(post.id))
      .all();
    const slate = rows.map(mapPostData);
    expect(slate).toHaveLength(1);
    const sources = new Map([[post.id, ["fixture"]]]);
    const results = await Promise.all(
      sample.map(async (viewer, index) => {
        const [shown] = await attributeFeedPage(viewer, slate, sources, 3);
        const request = shown?.recommendation?.requestId;
        if (!request || shown.id !== post.id)
          throw new Error("Missing exposure");
        const key = "rec:exposure:v1:" + viewer + ":" + request;
        keys.push(key);
        const context = await resolveRankingContext(viewer, post.id, request);
        expect(context).toMatchObject({
          ...assignment(viewer),
          requestId: request,
          position: 3,
          sources: ["fixture"],
        });
        expect(
          await resolveRankingContext(viewer, "other", request)
        ).toBeNull();
        expect(
          await resolveRankingContext(
            sample[(index + 1) % sample.length],
            post.id,
            request
          )
        ).toBeNull();
        if (index % 32 === 0) await redis.del(key);
        const later = await resolveRankingContext(viewer, post.id, request);
        expect(Boolean(later)).toBe(index % 32 !== 0);
        return {
          control: context?.variant === "control",
          lost: later === null,
        };
      })
    );
    const lost = results.filter((result) => result.lost).length;
    expect(lost).toBe(4);
    const control = results.filter((result) => result.control).length;
    expect(control).toBeGreaterThan(0);
    expect(control).toBeLessThan(sample.length);
    console.info(
      JSON.stringify({
        event: "synthetic.exposure",
        control,
        other: sample.length - control,
        initial: results.length,
        lost,
      })
    );
  } finally {
    if (previous === undefined)
      delete process.env.RECOMMENDATION_EXPERIMENT_PERCENT;
    else process.env.RECOMMENDATION_EXPERIMENT_PERCENT = previous;
    if (keys.length) await redis.del(...keys);
    await prisma.orm.public.Posts.where((row) =>
      row.userId.eq(author)
    ).deleteAndCount();
    await prisma.orm.public.Users.where((row) =>
      row.id.eq(author)
    ).deleteAndCount();
  }
}, 30000);
