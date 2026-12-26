import { createHash } from "node:crypto";

import { XMLParser } from "fast-xml-parser";
import { decode } from "he";

import type { Outlet, WorldStory } from "./stories";

interface Element {
  "@_href"?: string;
  "@_url"?: string;
  "@_type"?: string;
  "@_medium"?: string;
  "@_rel"?: string;
  "#text"?: string;
  name?: string;
}
type Entry = Record<
  string,
  string | Element | Element[] | string[] | undefined
>;

function list<T>(value: T | T[] | undefined): T[] {
  if (Array.isArray(value)) {
    return value;
  }
  return value ? [value] : [];
}

function plain(value: unknown): string {
  if (typeof value === "string") {
    return decode(value.replaceAll(/<[^>]+>/g, " "))
      .replaceAll(/\s+(?=[.,!?;:’])/g, "")
      .replaceAll(/\s+/g, " ")
      .replaceAll("( ", "(")
      .replaceAll(" )", ")")
      .trim();
  }
  if (value && typeof value === "object" && "#text" in value) {
    return plain(value["#text"]);
  }
  return "";
}

function plainContent(value: Entry[string]) {
  if (value && typeof value === "object" && "#text" in value) {
    return value["#text"] ?? "";
  }
  return "";
}

function description(source: Outlet, item: Entry, html: string, title: string) {
  if (source === "lobsters") {
    return "";
  }
  if (source === "nasa" && title.startsWith("APOD:")) {
    return plain(html.split("Explanation:")[1]?.split("</p>")[0]);
  }
  const summary = plain(item.summary ?? item.description);
  if (source === "hackernews") {
    return summary.split("Article URL:")[0].split("Comments URL:")[0].trim();
  }
  if (source === "atlantic") {
    const opening = html
      .replaceAll(/<figure\b[^>]*>[\s\S]*?<\/figure>/gi, "")
      .split("</p>")
      .slice(0, 2)
      .map(plain)
      .join(" ")
      .trim();
    if (opening.length > summary.length) {
      return opening;
    }
  }
  return summary.replace(/\s*Read more$/i, "");
}

function webUrl(value?: string) {
  if (!value || value.length > 4096 || !URL.canParse(value)) {
    return;
  }
  const url = new URL(value);
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return;
  }
  if (url.username || url.password) {
    return;
  }
  return url.href;
}

function parseItem(source: Outlet, item: Entry): WorldStory | undefined {
  const links = list<string | Element>(item.link);
  const link =
    links.find(
      (entry) => typeof entry === "string" || entry["@_rel"] === "alternate"
    ) ?? links[0];
  const href = webUrl(typeof link === "string" ? link : link?.["@_href"]);
  const title = plain(item.title).slice(0, 400);
  if (!href || !title) {
    return;
  }
  const canonical = new URL(href);
  const params = [...canonical.searchParams.keys()];
  for (const param of params) {
    if (param.startsWith("utm_")) {
      canonical.searchParams.delete(param);
    }
  }
  const url = canonical.href;
  const raw = item["content:encoded"] ?? item.description ?? item.content;
  const html = typeof raw === "string" ? raw : plainContent(raw);
  const elements = [
    item.enclosure,
    item["media:content"],
    item["media:thumbnail"],
  ]
    .flatMap((value) => list<string | Element>(value))
    .filter((entry): entry is Element => typeof entry === "object");
  let image: string | undefined;
  let media: WorldStory["media"];
  for (const element of elements) {
    const src = webUrl(element["@_url"]);
    if (!src) {
      continue;
    }
    const kind = element["@_medium"] ?? element["@_type"]?.split("/")[0];
    if (kind === "video" || kind === "audio") {
      media = { kind, url: src };
    } else if (!kind || kind === "image") {
      image ??= src;
    }
  }
  const inline = /<img\b[^>]*?\ssrc=["'](?<src>[^"']+)["']/i.exec(html)?.groups
    ?.src;
  image ??= inline ? webUrl(decode(inline)) : undefined;
  const discussion = webUrl(plain(item.comments));
  const hnId =
    source === "hackernews" && discussion
      ? Number(new URL(discussion).searchParams.get("id"))
      : undefined;
  if (source === "hackernews" && (!hnId || !Number.isSafeInteger(hnId))) {
    return;
  }
  const author = item.author ?? item["dc:creator"];
  const by =
    typeof author === "object" && "name" in author ? author.name : author;
  const summary = description(source, item, html, title);
  return {
    author:
      (source === "lobsters"
        ? plain(by)
            .split(/ (?:via|by) /)
            .pop()
        : plain(by)
      )?.slice(0, 100) ?? "",
    discussion,
    hnId,
    image,
    media,
    key: createHash("sha256")
      .update(`${source}:${hnId ?? url}`)
      .digest("hex"),
    points: hnId
      ? Number(/Points: (?<count>\d+)/.exec(html)?.groups?.count ?? 0)
      : undefined,
    comments: hnId
      ? Number(/# Comments: (?<count>\d+)/.exec(html)?.groups?.count ?? 0)
      : undefined,
    published:
      Date.parse(plain(item.published ?? item.pubDate ?? item.updated)) || 0,
    source,
    summary:
      summary.length > 1000
        ? `${summary.slice(0, 1000).replace(/\s+\S*$/, "")}…`
        : summary,
    tags: list<string | Element>(item.category)
      .map(plain)
      .filter(Boolean)
      .slice(0, 3)
      .map((tag) => tag.slice(0, 42)),
    title,
    url,
  };
}

export function parseFeed(source: Outlet, xml: string) {
  if (/<!DOCTYPE/i.test(xml.split(/<(?:rss|feed)\b/, 1)[0])) {
    throw new Error("Unexpected document type");
  }
  const parsed: {
    rss?: { channel?: { item?: Entry[] } };
    feed?: { entry?: Entry[] };
  } = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    isArray: (name) => name === "item" || name === "entry",
  }).parse(xml);
  const entries = parsed.rss?.channel?.item ?? parsed.feed?.entry ?? [];
  return entries
    .slice(0, 50)
    .map((entry) => parseItem(source, entry))
    .filter((story): story is WorldStory => Boolean(story));
}
