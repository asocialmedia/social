import {
  and,
  getUserDataQuery,
  getUserProfileSummary,
  mapUserData,
  prisma,
} from "@asm/db";
import { NextResponse } from "next/server";

import { getSessionFromApi } from "@/lib/auth/session";

export async function GET(
  _request: Request,
  context: { params: Promise<{ userId: string }> }
) {
  try {
    const { userId } = await context.params;

    if (!userId) {
      return NextResponse.json(
        { message: "User ID is required" },
        { status: 400 }
      );
    }

    // Public projection only: never serialize a raw Prisma user row, which
    // would include email, passwordHash and OAuth provider ids.
    const session = await getSessionFromApi();
    const viewerId = session?.user?.id ?? "";

    const userRow = await getUserDataQuery(prisma.orm, viewerId)
      .where((row) =>
        and(row.id.eq(userId), row.accountDeletionAcceptedAt.isNull())
      )
      .first();
    const user = userRow ? mapUserData(userRow) : null;

    if (!user) {
      return NextResponse.json({ message: "User not found" }, { status: 404 });
    }

    const summary = await getUserProfileSummary(prisma.orm, userId, viewerId);
    return NextResponse.json({ ...user, ...summary });
  } catch (error) {
    console.error("Error fetching user:", error);
    return NextResponse.json(
      { message: "Failed to fetch user data" },
      { status: 500 }
    );
  }
}
