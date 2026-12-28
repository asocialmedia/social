import {
  DEFAULT_EXPLORE_PEOPLE_LIMIT,
  explorePeopleResponseSchema,
  personKey,
} from "@asm/protocols/discovery";
import type {
  ExplorePeopleResponse,
  ExplorePeopleSourceFilter,
  ExplorePerson,
} from "@asm/protocols/discovery";
import { z } from "zod";

import { withAuthHeaders } from "@/lib/network/auth-headers";
import { getWithTimeout } from "@/lib/network/http-get";

export class ExplorePeopleApiError extends Error {
  readonly code: string;
  readonly status: number;

  constructor(message: string, status: number, code = "unavailable") {
    super(message);
    this.name = "ExplorePeopleApiError";
    this.status = status;
    this.code = code;
  }
}

export interface ExplorePeopleQuery {
  cursor?: string | null;
  followingOnly: boolean;
  includeNewJoins?: boolean;
  limit?: number;
  newOnly: boolean;
  query: string;
  source: ExplorePeopleSourceFilter;
}

export interface ExplorePeopleRequestOptions {
  apiBase: string;
  baseFetch?: typeof fetch;
  cookie?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
}

const errorBodySchema = z.object({ error: z.string() });
const externalFollowSchema = z.object({ following: z.boolean() });

export function buildExplorePeoplePath(params: ExplorePeopleQuery): string {
  const search = new URLSearchParams({
    federated: "1",
    limit: String(params.limit ?? DEFAULT_EXPLORE_PEOPLE_LIMIT),
    source: params.source,
  });
  const trimmed = params.query.trim();
  if (trimmed) {
    search.set("q", trimmed);
  }
  if (params.newOnly) {
    search.set("newOnly", "1");
  }
  if (params.followingOnly) {
    search.set("followingOnly", "1");
  }
  if (params.includeNewJoins) {
    search.set("includeNewJoins", "1");
  }
  if (params.cursor) {
    search.set("cursor", params.cursor);
  }
  return `/api/explore/people?${search.toString()}`;
}

export function mergePeoplePages(
  existing: readonly ExplorePerson[],
  incoming: readonly ExplorePerson[]
): ExplorePerson[] {
  const map = new Map<string, ExplorePerson>();
  for (const person of existing) {
    map.set(personKey(person), person);
  }
  for (const person of incoming) {
    const key = personKey(person);
    if (!map.has(key)) {
      map.set(key, person);
    }
  }
  return [...map.values()];
}

export function externalFollowErrorMessage(code: string): string {
  if (code === "follow_limit") {
    return "You can follow up to 100 external accounts.";
  }
  if (code === "author_inactive") {
    return "This external account is no longer active.";
  }
  if (code === "author_blocked") {
    return "You can't follow this account.";
  }
  if (code === "tracking_capacity") {
    return "External following is temporarily at capacity.";
  }
  return "Couldn't update follow. Please try again.";
}

export async function fetchExplorePeoplePage(
  params: ExplorePeopleQuery,
  options: ExplorePeopleRequestOptions
): Promise<ExplorePeopleResponse> {
  const path = buildExplorePeoplePath(params);
  const response = await getWithTimeout(
    `${options.apiBase}${path}`,
    {
      headers: withAuthHeaders({}, options.cookie ?? null),
      signal: options.signal,
    },
    {
      baseFetch: options.baseFetch ?? fetch,
      timeoutMs: options.timeoutMs ?? 12_000,
    }
  );
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsedError = errorBodySchema.safeParse(payload);
    const code = parsedError.success ? parsedError.data.error : "unavailable";
    throw new ExplorePeopleApiError(
      `Explore people request failed (${response.status})`,
      response.status,
      code
    );
  }
  return explorePeopleResponseSchema.parse(payload);
}

export async function mutateExternalFollow(
  person: Pick<ExplorePerson, "id" | "source">,
  active: boolean,
  options: ExplorePeopleRequestOptions
): Promise<{ following: boolean }> {
  if (person.source === "asm") {
    throw new Error("External account required");
  }
  const response = await (options.baseFetch ?? fetch)(
    `${options.apiBase}/api/protocols/${person.source}/follows`,
    {
      body: JSON.stringify({ active, actor: person.id }),
      headers: withAuthHeaders(
        { "content-type": "application/json" },
        options.cookie ?? null
      ),
      method: "POST",
      signal:
        options.signal ?? AbortSignal.timeout(options.timeoutMs ?? 20_000),
    }
  );
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const parsedError = errorBodySchema.safeParse(payload);
    const code = parsedError.success ? parsedError.data.error : "unavailable";
    throw new ExplorePeopleApiError(
      externalFollowErrorMessage(code),
      response.status,
      code
    );
  }
  return externalFollowSchema.parse(payload);
}
