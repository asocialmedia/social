import { prisma } from "@asm/db";

export function disposableUsers(description: string) {
  if (process.env.ASM_TEST_CONTAINERS !== "1") {
    throw new Error(`Run ${description} with bun run test --integration.`);
  }
  const ids = new Set<string>();
  return {
    async clean() {
      if (ids.size > 0) {
        await prisma.orm.public.Posts.where((row) =>
          row.userId.in([...ids])
        ).deleteAndCount();
        await prisma.orm.public.Comments.where((row) =>
          row.userId.in([...ids])
        ).deleteAndCount();
        await prisma.orm.public.Users.where((user) =>
          user.id.in([...ids])
        ).deleteAndCount();
        ids.clear();
      }
    },
    async create() {
      const id = crypto.randomUUID();
      await prisma.orm.public.Users.create({
        displayName: description,
        email: `${id}@example.test`,
        id,
        username: id,
      });
      ids.add(id);
      return id;
    },
  };
}
