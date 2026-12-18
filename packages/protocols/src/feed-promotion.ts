// Eligibility only. A negative score must never change a post's stored aura.
const disclosure =
  /(?:^|\s)#(?:ad|ads|sponsored|paidpartner(?:ship)?|affiliate|publi|werbung)(?![\p{L}\p{N}_])|\b(?:paid partnership with|sponsored by|affiliate links? disclosure|i earn a commission)\b/iu;
const conversion =
  /\b(?:(?:shop|order|preorder|buy|book) (?:now|today|here|in bulk)|(?:dm|message|whatsapp|contact) (?:me |us )?(?:to (?:order|buy|purchase|book)|for (?:pricing|orders?|prices?|a quote))|use (?:my |our |the )?(?:promo |discount |referral |coupon )?code [a-z0-9_-]{3,}|(?:promo|coupon|discount|referral) code[: ]+\s*[a-z0-9_-]{3,}|commandez maintenant|compra ahora|compre agora)\b/i;
const vendor =
  /\b(?:dealers?|distributors?|suppliers?|manufacturers?|wholesalers?) (?:in|of|for|near) [\p{L}\d]/iu;
const pitch =
  /\b(?:premium|quality|trusted|leading|affordable|best prices?|wholesale|bulk orders?|factory prices?|free shipping|limited time|exclusive offer|sale ends|while stocks last|link in (?:my |our )?bio)\b/i;
const offer =
  /\b(?:save (?:up to )?|get )?\d{1,3}\s*%\s*(?:off|discount)|\b(?:on sale now|for sale|free shipping|order yours|starting at|buy one get one)\b/i;
const storefront =
  /(?:maps\.app\.goo\.gl\/|goo\.gl\/maps\/|google\.com\/maps|maps\.google\.com|maps\.apple\.com)/i;
const appointmentPitch =
  /\b(?:offers? (?:specialized|specialist|personalized)|care by dr|book (?:your |an )?(?:appointment|consultation))\b/i;
const businessCopy =
  /\b(?:suppliers?|wholesale|distributors?|dealers?|manufacturers?|visit (?:us|our store)|one stop shop|industrial (?:applications|solutions|products)|product range)\b/i;
const saleCampaign =
  /\b(?:winter|summer|spring|autumn|holiday|steam|flash|black friday|weekend) sale\b|\b(?:ends|until|through) (?:tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i;
const paidDownload =
  /\b(?:paid (?:digital )?(?:[a-z-]+ ){0,3}(?:guide|course|ebook|template|download)|get (?:my|our) (?:guide|course|ebook|template))\b/i;
const price = /(?:[$£€₹]|\b(?:USD|INR|EUR|GBP)\s*)\d/i;
const contact =
  /https?:\/\/|\b(?:whatsapp|call us|dm me|link in bio|contact us|[a-z\d-]+\.(?:com|shop|store)\b)/i;

function field(value: unknown, key: string): unknown {
  return value && typeof value === "object" && Object.hasOwn(value, key)
    ? Reflect.get(value, key)
    : undefined;
}

function copy(value: unknown): string {
  return typeof value === "string" ? value.slice(0, 4096) : "";
}

// Require independent sales signals because screenshots can quote articles.
export function promotionalImageText(value: unknown): boolean {
  if (!value) {
    return false;
  }
  const text = copy(value).normalize("NFKC").replaceAll(/\s+/g, " ").trim();
  if (
    /\b(?:scam alert|beware of|fraud warning|avoid this scam)\b/i.test(text)
  ) {
    return false;
  }
  const action =
    conversion.test(text) ||
    /\b(?:reserve now|book your slot|book an appointment|call now|order via|contact us today)\b/i.test(
      text
    );
  const channel =
    contact.test(text) ||
    /\b(?:call|phone|tel|contact)\b.{0,12}\+?(?:\d[ .()-]*){7,15}/i.test(text);
  return (
    (action && (channel || offer.test(text) || price.test(text))) ||
    (offer.test(text) && channel)
  );
}

function score(post: unknown): number {
  if (!post) {
    return 0;
  }
  const link = field(post, "externalLink");
  const media =
    field(post, "media") ??
    field(post, "attachments") ??
    field(post, "postMedias");
  if (
    Array.isArray(media) &&
    media
      .slice(0, 8)
      .some(
        (item) =>
          field(item, "promotionalImage") === true ||
          promotionalImageText(field(item, "ocrText"))
      )
  ) {
    return -90;
  }
  const text = [
    copy(field(post, "content")),
    copy(field(post, "text")),
    copy(field(link, "title")),
    copy(field(link, "description")),
    ...(Array.isArray(media)
      ? media
          .slice(0, 8)
          .map((item) => copy(field(item, "alt") ?? field(item, "altText")))
      : []),
  ]
    .join(" ")
    .normalize("NFKC")
    .replaceAll(/[\u200B-\u200D\uFEFF]/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();
  if (!text) {
    return 0;
  }
  if (disclosure.test(text) || conversion.test(text)) {
    return -100;
  }
  // A price, brand, phone number or link alone says nothing about sales intent.
  if (vendor.test(text) && pitch.test(text) && !text.endsWith("?")) {
    return -90;
  }
  const linkUrl = copy(field(link, "url"));
  if (
    paidDownload.test(text) &&
    price.test(text) &&
    (linkUrl || contact.test(text))
  ) {
    return -90;
  }
  if (
    (storefront.test(text) || storefront.test(linkUrl)) &&
    (businessCopy.test(text) || appointmentPitch.test(text)) &&
    !text
      .split(/https?:/i, 1)[0]
      ?.trimEnd()
      .endsWith("?")
  ) {
    return -85;
  }
  if (/\bvisit now\b/i.test(text) && (contact.test(text) || linkUrl)) {
    return -85;
  }
  if (
    offer.test(text) &&
    (contact.test(text) || saleCampaign.test(text) || linkUrl)
  ) {
    return -80;
  }
  return 0;
}

export function feedPromotionScore(post: unknown): number {
  const external = field(post, "external");
  const own = score(post) || score(external);
  if (own) {
    return own;
  }
  const embedded =
    field(post, "quote") ??
    field(external, "quote") ??
    field(post, "parentPost");
  return embedded ? score(embedded) || score(field(embedded, "external")) : 0;
}

export function isFeedPromotion(post: unknown): boolean {
  return feedPromotionScore(post) < 0;
}
