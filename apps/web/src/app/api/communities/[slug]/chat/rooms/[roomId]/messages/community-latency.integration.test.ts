import { expect, mock, test } from "bun:test";

import { reportLatency } from "@asm/config/local-latency";
import {
  createCommunityChatChannel,
  prisma,
  sendCommunityChatMessage,
} from "@asm/db";
import type { CommunityChatMessage } from "@asm/messages";

import { disposableUsers } from "@/lib/test-support/disposable-users";

// oxlint-disable no-await-in-loop -- Serialize requests to verify every acknowledgement and change.
const users = disposableUsers("Community chat latency");
let viewer = "";
mock.module("@/lib/auth/session", () => ({
  getSessionCheckFromApi: () => ({ result: { user: { id: viewer } } }),
}));
const { GET, POST } = await import("./route");
const events = await import("../events/route");

test.skipIf(process.env.ASM_BENCH_COMMUNITY !== "1")(
  "local latency community clients",
  async () => {
    const { launch } = await import("puppeteer-core");
    const browser = await launch({
      executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
    });
    const signal = AbortSignal.timeout(45_000);
    const slug = `bench${crypto.randomUUID().slice(0, 8)}`;
    const abort = new AbortController();
    let cleanup: (() => void) | undefined;
    try {
      const owner = await users.create();
      const member = await users.create();
      const community = await prisma.orm.public.Communities.create({
        _type: "PUBLIC",
        activeMemberCount: 2,
        name: "Benchmark",
        slug,
        description: "Community fixture",
        ownerId: owner,
      });
      for (const userId of [owner, member]) {
        await prisma.orm.public.CommunityMembers.create({
          communityId: community.id,
          role: userId === owner ? "OWNER" : "PARTICIPANT",
          status: "ACTIVE",
          userId,
        });
      }
      const { id: roomId } = await createCommunityChatChannel({
        channelType: "TEXT",
        communityId: community.id,
        creatorId: owner,
        name: "general",
      });
      let previous = "";
      let cursor = "0";
      for (let i = 0; i < 50; i += 1) {
        const seed = await sendCommunityChatMessage({
          roomId,
          userId: owner,
          content: `Seed ${String(i)}`,
          clientId: crypto.randomUUID(),
        });
        previous = seed.message.id;
        cursor = seed.message.changeSequence;
      }
      const context = { params: Promise.resolve({ roomId, slug }) };
      const path = `/api/communities/${slug}/chat/rooms/${roomId}/messages`;
      const delay = Number(process.env.ASM_BENCH_RTT_MS ?? 0);
      let start = 0;
      const timings = new Map<string, number[]>();
      let client = "warmup";
      let record = false;
      const save = (label: string, value: number) => {
        if (!record) {
          return;
        }
        const name = `${client} ${label}`;
        const samples = timings.get(name) ?? [];
        samples.push(value);
        timings.set(name, samples);
      };
      const server = Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        async fetch(req) {
          const url = new URL(req.url);
          if (url.pathname === "/") {
            return new Response("<title>Benchmark</title>", {
              headers: { "content-type": "text/html" },
            });
          }
          if (url.pathname !== path) {
            return new Response(null, { status: 404 });
          }
          if (delay) {
            await Bun.sleep(delay);
          }
          const begun = performance.now();
          if (req.method === "POST") {
            start = begun;
          }
          const response = await (req.method === "POST" ? POST : GET)(
            req,
            context
          );
          save(`${req.method} handler`, performance.now() - begun);
          return response;
        },
      });
      cleanup = () => server.stop(true);
      const { origin } = server.url;
      viewer = member;
      const stream = await events.GET(
        new Request(
          `${origin}${path.replace(/messages$/, "events")}?after=${cursor}`,
          { signal: abort.signal }
        ),
        context
      );
      expect(stream.status).toBe(200);
      const reader = stream.body?.getReader();
      if (!reader) {
        throw new Error("Missing event stream");
      }
      let buffer = "";
      const decoder = new TextDecoder();
      const event = async (name: string) => {
        while (!signal.aborted) {
          const end = buffer.indexOf("\n\n");
          if (end === -1) {
            const next = await reader?.read();
            if (!next || next.done) {
              throw new Error("Stream ended");
            }
            buffer += decoder.decode(next.value, { stream: true });
          } else {
            const block = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (block.includes(`event: ${name}`)) {
              return block;
            }
          }
        }
        throw new Error("Stream timeout");
      };
      signal.addEventListener("abort", () => abort.abort(), { once: true });
      await event("connected");
      const page = await browser.newPage();
      await page.goto(origin);
      const seen = new Set<string>();
      for (let i = 0; i < 22; i += 1) {
        record = i >= 2;
        client = i % 2 ? "Android client under Bun" : "Chrome";
        viewer = owner;
        const clientId = crypto.randomUUID();
        const live = event("change").then((block) => ({
          at: performance.now(),
          block,
        }));
        let result: {
          id: string;
          count: number;
          sendMs: number;
          readMs: number;
        };
        if (i % 2) {
          const proc = Bun.spawn(
            [
              "bun",
              "apps/mobile/src/features/communities/lib/community-latency.ts",
              origin,
              slug,
              roomId,
              clientId,
              previous,
            ],
            { stderr: "inherit", stdout: "pipe" }
          );
          const json = await new Response(proc.stdout).text();
          expect(await proc.exited).toBe(0);
          result = JSON.parse(json);
        } else {
          result = await page.evaluate(
            async (url, id, prior) => {
              const sendStart = performance.now();
              const post = await fetch(url, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body: JSON.stringify({ content: id, clientId: id }),
              });
              if (post.status !== 201) {
                throw new Error(`Unexpected send status ${post.status}`);
              }
              const { message } = await post.json();
              const sendMs = performance.now() - sendStart;
              if (message.payload?.content !== id || !message.id) {
                throw new Error("Invalid acknowledgement");
              }
              const readStart = performance.now();
              const response = await fetch(`${url}?limit=50`, {
                cache: "no-store",
              });
              const { messages } = await response.json();
              const readMs = performance.now() - readStart;
              if (
                !response.ok ||
                !messages.some(
                  (row: CommunityChatMessage) => row.id === prior
                ) ||
                messages.at(-1)?.id !== message.id
              ) {
                throw new Error("Missing rows");
              }
              return { id: message.id, count: messages.length, sendMs, readMs };
            },
            path,
            clientId,
            previous
          );
        }
        expect(result.count).toBe(50);
        expect(seen.has(result.id)).toBe(false);
        seen.add(result.id);
        const delivered = await live;
        expect(delivered.block).toContain(result.id);
        expect(delivered.block).toContain(clientId);
        save("POST to ack", result.sendMs);
        save("read 50", result.readMs);
        save("handler start to recipient stream", delivered.at - start);
        previous = result.id;
      }
      expect(timings.size).toBe(10);
      for (const [label, times] of timings) {
        expect(times).toHaveLength(10);
        reportLatency(label, times);
      }
    } finally {
      abort.abort();
      cleanup?.();
      await browser.close();
      await prisma.orm.public.Communities.where({ slug }).deleteAndCount();
      await users.clean();
    }
  },
  60_000
);
