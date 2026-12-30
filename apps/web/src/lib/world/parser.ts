import { createHash } from "node:crypto";

import { XMLParser } from "fast-xml-parser";
import { decode } from "he";

import type { Outlet, WorldStory } from "./stories";

interface Element {
  "@_views"?: string;
  "@_viewCount"?: string;
  "media:statistics"?: Element;
  "yt:statistics"?: Element;
  statistics?: Element;
  "@_term"?: string;
  "@_href"?: string;
  "@_url"?: string;
  "@_width"?: string;
  "@_height"?: string;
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

export function webUrl(value?: string) {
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

// Read only publisher counters on the entry or its media metadata.
function publisherViews(item: Entry): number | undefined {
  const candidates: unknown[] = [
    item.views,
    item.viewCount,
    item.viewcount,
    item.view_count,
    item["view-count"],
    item["media:views"],
    item["yt:views"],
  ];
  for (const container of [
    item,
    item["media:community"],
    item["media:group"],
    item["media:content"],
  ]) {
    if (
      !container ||
      typeof container !== "object" ||
      Array.isArray(container)
    ) {
      continue;
    }
    for (const key of [
      "media:statistics",
      "yt:statistics",
      "statistics",
    ] as const) {
      const stats = container[key];
      if (stats && typeof stats === "object" && !Array.isArray(stats)) {
        candidates.push(stats["@_views"], stats["@_viewCount"]);
      }
    }
  }
  for (const candidate of candidates) {
    const raw =
      typeof candidate === "object" && candidate && "#text" in candidate
        ? candidate["#text"]
        : candidate;
    if (
      typeof raw !== "string" ||
      !/^(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+)$/u.test(raw.trim())
    ) {
      continue;
    }
    const count = Number(raw.replaceAll(",", ""));
    if (Number.isSafeInteger(count)) {
      return count;
    }
  }
  return undefined;
}

function imageWidthOf(element: Element, src: string): number {
  const attr = Number(element["@_width"]);
  if (Number.isFinite(attr) && attr > 0) {
    return attr;
  }
  const param = Number(new URL(src).searchParams.get("width"));
  return Number.isFinite(param) && param > 0 ? param : 0;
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
  let imageWidth = -1;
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
      // Pick the widest candidate so multi-size feeds (e.g. The Guardian's
      // 140/460/700px entries) serve crisp photos instead of the first tiny one.
      const width = imageWidthOf(element, src);
      if (!image || width > imageWidth) {
        image = src;
        imageWidth = width;
      }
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
    viewCount: publisherViews(item),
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
    tags: [
      item.category,
      item["dc:subject"],
      item["media:category"],
      ...["media:keywords", "itunes:keywords", "keywords"].flatMap((field) =>
        list<string | Element>(item[field]).flatMap((value) =>
          plain(value)
            .split(",")
            .map((keyword) => keyword.trim())
        )
      ),
    ]
      .flatMap((value) => list<string | Element>(value))
      .map((value) =>
        plain(typeof value === "object" ? (value["@_term"] ?? value) : value)
      )
      .filter(Boolean)
      .slice(0, 20)
      .map((tag) => tag.slice(0, 64)),
    title,
    url,
  };
}

// Some publishers embed complete HTML documents in article CDATA. Remove
// inert HTML declarations from those text ranges before checking the XML.
// Never pass an entity or a document type declaration to the XML parser.
function stripEmbeddedHtmlDeclarations(xml: string) {
  if (!/<!DOCTYPE html/iu.test(xml)) {
    return xml;
  }
  let offset = 0;
  const chunks: string[] = [];
  for (;;) {
    const start = xml.indexOf("<![CDATA[", offset);
    if (start === -1) {
      break;
    }
    const end = xml.indexOf("]]>", start + 9);
    if (end === -1) {
      break;
    }
    chunks.push(
      xml.slice(offset, start),
      xml
        .slice(start, end)
        .replaceAll(
          /<!DOCTYPE html(?: PUBLIC "[^"<>[\]]{1,120}" "[^"<>[\]]{1,240}")?\s*>/giu,
          ""
        )
    );
    offset = end;
  }
  return chunks.join("") + xml.slice(offset);
}

export function parseFeed(source: Outlet, input: string) {
  const xml = stripEmbeddedHtmlDeclarations(input);
  if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) {
    throw new Error("Unexpected document type");
  }
  const parsed: {
    rss?: { channel?: { item?: Entry[] } };
    feed?: { entry?: Entry[] };
  } = new XMLParser({
    ignoreAttributes: false,
    parseTagValue: false,
    processEntities: { maxTotalExpansions: 50_000, maxExpansionDepth: 4 },
    isArray: (name) => name === "item" || name === "entry",
  }).parse(xml);
  const entries = parsed.rss?.channel?.item ?? parsed.feed?.entry ?? [];
  return entries
    .slice(0, 1000)
    .map((entry) => parseItem(source, entry))
    .filter((story): story is WorldStory => Boolean(story));
}
