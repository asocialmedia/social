import { createHash } from "node:crypto";

import {
  cacheCaptionRanks,
  matchesCaptionLanguage,
  normalizeInterest,
} from "@asm/protocols/discovery";
import { francAll } from "franc-min";
import model from "wink-eng-lite-web-model";
import winkNLP from "wink-nlp";

const nlp = winkNLP(model, ["sbd", "pos"]);
// wink-nlp's declarations misdescribe the internal addon argument; preserve the helper's identity for its runtime dispatcher.
const lemma = nlp.its.lemma as unknown as typeof nlp.its.normal;

const rankCaption = cacheCaptionRanks(francAll, (body) =>
  createHash("sha256").update(body).digest("base64url")
);

// Receipts require two Unicode code points. A single supplementary character
// already occupies two UTF-16 units. Keep the existing storage ceiling.
export function isNetworkContentTopic(value: unknown): value is string {
  return (
    typeof value === "string" && value.length <= 64 && /^.{2}/su.test(value)
  );
}

// Metadata remains authoritative across languages; the lightweight English model only adds weak lexical context.
export function networkContentTopics(
  text: string,
  declared: readonly string[] = [],
  languages: readonly string[] = []
): string[] {
  const explicit = [
    ...declared,
    ...(text.match(/#[\p{L}\p{N}\p{M}_-]+/gu) ?? []),
  ].map(normalizeInterest);
  const english =
    !languages.length ||
    languages.some((language) => language.split("-")[0] === "en");
  const nouns = english
    ? nlp
        .readDoc(text.slice(0, 4000).replaceAll(/https?:\/\/\S+/gu, " "))
        .tokens()
        .filter(
          (token) =>
            ["NOUN", "PROPN"].includes(token.out(nlp.its.pos)) &&
            !token.out(nlp.its.stopWordFlag)
        )
        .out(lemma)
    : [];
  return [...new Set([...explicit, ...nouns.map(normalizeInterest)])]
    .filter(isNetworkContentTopic)
    .slice(0, 20);
}

export function networkLanguageMatches(
  text: string,
  languages: readonly string[],
  preference: string | readonly string[]
): boolean {
  const prefs = typeof preference === "string" ? [preference] : preference;
  return matchesCaptionLanguage(text, languages, prefs, rankCaption);
}

export function networkRegionalAffinity(
  text: string,
  topics: string[],
  region: string,
  language = "en"
): number {
  if (!/^[A-Z]{2}$/u.test(region)) {
    return 0;
  }
  const names = [
    new Intl.DisplayNames([language, "en"], { type: "region" }).of(region),
    new Intl.DisplayNames(["en"], { type: "region" }).of(region),
  ].filter((name): name is string => Boolean(name && name !== region));
  const content = `${text} ${topics.join(" ")}`.normalize("NFKC").toLowerCase();
  return names.some((name) => {
    const escaped = name
      .toLowerCase()
      .replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(
      `(?:^|[^\\p{L}\\p{N}_])${escaped}(?=$|[^\\p{L}\\p{N}_])`,
      "u"
    ).test(content);
  })
    ? 1
    : 0;
}
