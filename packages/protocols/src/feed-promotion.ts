import {
  isPromotionCommentary,
  promotionDestination,
  promotionFeatures,
  promotionLinks,
  assessPromotion,
} from "./promotion-intent";
// Eligibility only. A negative score must never change a post's stored aura.
const disclosure =
  /(?:^|\s)#(?:ad|ads|sponsored|paidpartner(?:ship)?|affiliate|publi|werbung)(?![\p{L}\p{N}_])|\b(?:paid partnership with|this (?:post|video|episode) is sponsored by|affiliate links? disclosure|i earn a commission)\b/iu;
const conversion =
  /\b(?:(?:shop|order|preorder|buy|book) (?:now|today|here|in bulk)|(?:dm|message|whatsapp|contact) (?:me |us )?(?:to (?:order|buy|purchase|book)|for (?:pricing|orders?|prices?|a quote))|use (?:my |our |the )?(?:promo |discount |referral |coupon )?code [a-z0-9_-]{3,}|(?:promo|coupon|discount|referral) code[: ]+\s*[a-z0-9_-]{3,}|commandez maintenant|compra ahora|compre agora)\b/i;
const vendor =
  /\b(?:dealers?|distributors?|suppliers?|manufacturers?|wholesalers?) (?:in|of|for|near) [\p{L}\d]/iu;
const pitch =
  /\b(?:premium|quality|trusted|leading|affordable|best prices?|wholesale|bulk orders?|factory prices?|free shipping|limited time|exclusive offer|sale ends|while stocks last|link in (?:my |our )?bio)\b/i;
const offer =
  /\b(?:save (?:up to )?|get )?\d{1,3}\s*%\s*(?:off|discount)|\b(?:on sale now|for sale|free shipping|order yours|starting at|buy one get one)\b/i;
const stockAnnouncement =
  /^[^\p{L}\p{N}\p{Quotation_Mark}]{0,16}(?:in stock now|now in stock|back in stock|pre[- ]?orders? (?:now )?open)\b/iu;
const storefront =
  /(?:maps\.app\.goo\.gl\/|goo\.gl\/maps\/|google\.[a-z.]+\/maps|maps\.google\.[a-z.]+|maps\.apple\.com)/i;
const mapSiteName = /^(?:google|apple)\s+maps$/i;
const appointmentPitch =
  /\b(?:(?:offers?|provides?|delivers?|ensures?|specializ(?:es?|ing)|focused on|known for|committed to|dedicated to)\b.{0,45}\b(?:specialized|specialist|personalized|personalised|comprehensive|expert|advanced|quality|trusted|modern|accurate|timely|tailored|compassionate|evidence[- ]based|medical|clinical|patient|dental|diagnostic|surgical|specialty)\s+(?:[a-z-]+\s+){0,3}(?:care|consultations?|diagnosis|evaluations?|management|treatments?|assessments?|guidance|support|services?|testing|monitoring)|care by dr\.?|book (?:your |an )?(?:appointment|consultation))\b/i;
const providerRole =
  /\b(?:dr\.?|doctor|specialist|surgeon|physician|dentist|clinic|hospital|centre|center|diagnostics?|laboratory|practitioner|optometrist|physiotherapist|therapist|cardiolog\w*|hematolog\w*|oncolog\w*|dermatolog\w*|orthop\w*|neurolog\w*|pediatr\w*|gynecol\w*|dealers?|distributors?|suppliers?|manufacturers?|wholesalers?|providers?|agency|studio|consultancy)\b/i;
const providerOffer =
  /\b(?:offers?|provides?|delivers?|ensures?|specializ(?:es?|ed|ing)|focused on|known for|committed to|dedicated to|available for|helps? (?:you|patients|clients|customers|businesses)|supports? (?:you|patients|clients|customers|businesses)|serves?|guides?|evaluates?|treats?|diagnos(?:es?|ing)|recommends?|assists?|handles?|performs?|addresses?|manages?|monitors?|combines?|tailors?|plans?)\b/i;
const providerSpecialty =
  /\b(?:cardiolog\w*|hematolog\w*|oncolog\w*|dermatolog\w*|orthop\w*|neurolog\w*|pediatr\w*|gynecol\w*|dental|psychiatr\w*|urolog\w*|nephrolog\w*|gastroenterolog\w*|endocrinolog\w*|pulmonolog\w*|rheumatolog\w*|ophthalmolog\w*|radiolog\w*)\b/i;
const providerService =
  /\b(?:consultations?|appointments?|care|treatments?|diagnosis|evaluations?|assessments?|management|testing|screening|monitoring|guidance|services?|solutions?|products?|supplies?|equipment|materials?|range)\b/i;
const firstPersonPronoun = /\b(?:i|i'm|i've|my|me|we|we're|we've|our|us)\b/i;
const trailingBareUrl = /\n\s*https?:\/\/\S+\s*$/i;
const minSeoListingLength = 350;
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

function linkCandidates(post: unknown) {
  const candidates: unknown[] = [];
  const externalLink = field(post, "externalLink");
  if (externalLink && typeof externalLink === "object") {
    candidates.push(externalLink);
  }
  const embeds = field(post, "embeds");
  if (Array.isArray(embeds)) {
    for (const item of embeds.slice(0, 4)) {
      if (item && typeof item === "object") {
        candidates.push(item);
      }
    }
  }
  return candidates;
}

// Share one revision input between background analysis and feed hydration.
// Never combine the title of one embed with a different destination.
export function promotionCard(post: unknown) {
  for (const item of linkCandidates(post)) {
    const url = copy(field(item, "url"));
    if (!url || url.length > 2048 || !promotionDestination("", url).domain) {
      continue;
    }
    const card = [copy(field(item, "title")), copy(field(item, "siteName"))]
      .join(" ")
      .normalize("NFKC")
      .replaceAll(/[\u200B-\u200D\uFEFF]/g, "")
      .replaceAll(/\s+/gu, " ")
      .trim()
      .slice(0, 2048);
    if (card) {
      return { card, url };
    }
  }
  return null;
}

function readLinks(post: unknown) {
  const candidates = linkCandidates(post);
  return {
    descriptions: candidates
      .map((item) => copy(field(item, "description")))
      .filter(Boolean),
    siteNames: candidates
      .map((item) => copy(field(item, "siteName")))
      .filter(Boolean),
    titles: candidates
      .map((item) => copy(field(item, "title")))
      .filter(Boolean),
    urls: candidates.map((item) => copy(field(item, "url"))).filter(Boolean),
  };
}

// Require both an authored sales pitch and a business destination on the same
// card. A service listing in a preview is common in reviews and public notices.
function servicePitch(message: string, post: unknown) {
  const body = message
    .replaceAll(/https?:\/\/\S+/giu, " ")
    .replaceAll(/\s+/gu, " ")
    .trim();
  if (
    /\b(?:i|my|me|tutorial|public notice|open[- ]source|free (?:support|services|assistance)|review|report|reported|spam|according to|the ad|relief|volunteers|non[- ]profit|criticizes|(?:article|guide) (?:on|about|of))\b/iu.test(
      body
    )
  ) {
    return false;
  }
  const conversionPitch =
    /\b(?:contact us today|contact us now|call us today|book now|request a quote|schedule a consultation)[.!\s]*$/iu.test(
      body
    ) &&
    /\b(?:we (?:provide|offer|deliver)|our team offers|get personali[sz]ed)\b/iu.test(
      body
    ) &&
    /\b(?:services|solutions|consultations|packages)\b/iu.test(body);
  const customWork =
    /\bwe (?:build|develop|design|create) (?:custom|tailored|bespoke)\b/iu.test(
      body
    ) &&
    /\b(?:for (?:businesses|clients|your business)|help businesses)\b/iu.test(
      body
    );
  if (!conversionPitch && !customWork) {
    return false;
  }
  const preview = promotionCard(post);
  return Boolean(
    preview &&
    /\b(?:provider|consultancy|agency|company|services|suppliers)\b/iu.test(
      preview.card
    ) &&
    !/\b(?:relief|charity|nonprofit|public services?)\b/iu.test(preview.card)
  );
}

// Require independent sales signals because screenshots can quote articles.
export function promotionalImageText(value: unknown): boolean {
  if (!value) {
    return false;
  }
  const text = copy(value).normalize("NFKC").replaceAll(/\s+/g, " ").trim();
  if (isPromotionCommentary(text)) {
    return false;
  }
  const action =
    conversion.test(text) ||
    /\b(?:reserve now|book your slot|book (?:a |an |your )?(?:appointment|consultation|visit|demo)|get (?:a |your )?(?:free )?quote|scan (?:the )?qr|visit us today|call now|order via|contact us today)\b/i.test(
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

const socialPath =
  /^\/(?:@[\w.-]+(?:@[\w.-]+)?|users\/[\w.-]+|ap\/users\/\d+|tags\/[^/]+)\/?$/iu;
const mentionLabel = /^@[\w.-]+(?:@[\w.-]+)?$/iu;

function stockDestination(href: unknown, label = ""): boolean {
  if (typeof href !== "string" || !href || href.length > 2048) {
    return false;
  }
  const destination = promotionDestination("", href);
  // Hashtags such as /tags/shop are navigation even though the final path looks commercial.
  if (
    destination.domain &&
    !destination.affiliate &&
    socialPath.test(new URL(href).pathname)
  ) {
    return false;
  }
  // A store or affiliate URL still counts when its label looks like a mention.
  if (destination.storefront || destination.affiliate) {
    return true;
  }
  return Boolean(destination.domain) && !mentionLabel.test(label.trim());
}

function hasCommentaryBeforeLinks(post: unknown, original: string) {
  const segments = field(post, "segments");
  const first = Array.isArray(segments) ? segments[0] : undefined;
  const ranges = field(first, "links");
  if (!Array.isArray(ranges) || field(first, "text") !== original) {
    return false;
  }
  // Remove only a suffix of linked labels, using the original UTF-16 offsets.
  let prose = original.trimEnd();
  for (let index = Math.min(ranges.length, 16) - 1; index >= 0; index -= 1) {
    const link = ranges[index];
    const start = field(link, "start");
    if (
      typeof start !== "number" ||
      !Number.isInteger(start) ||
      start < 0 ||
      start >= prose.length ||
      field(link, "end") !== prose.length
    ) {
      break;
    }
    prose = prose.slice(0, start).trimEnd();
  }
  return prose.length < original.length && isPromotionCommentary(prose);
}

function hasStockDestination(post: unknown, message: string, preview: string) {
  if (promotionLinks(message, preview).some((href) => stockDestination(href))) {
    return true;
  }
  const segments = field(post, "segments");
  if (!Array.isArray(segments)) {
    return false;
  }
  // Mastodon stores UTF-16 ranges against the original segment, before normalization.
  const ranges = field(segments[0], "links");
  if (Array.isArray(ranges)) {
    const text = copy(field(segments[0], "text"));
    return ranges.slice(0, 16).some((link) => {
      const start = field(link, "start");
      const end = field(link, "end");
      const label =
        typeof start === "number" && typeof end === "number"
          ? text.slice(start, end)
          : "";
      return stockDestination(field(link, "href"), label);
    });
  }
  return segments
    .slice(0, 32)
    .some((segment) =>
      stockDestination(field(segment, "href"), copy(field(segment, "text")))
    );
}

function score(post: unknown): number {
  if (!post) {
    return 0;
  }
  const links = readLinks(post);
  const linkUrl = links.urls[0] ?? "";
  const original = copy(field(post, "content")) || copy(field(post, "text"));
  const hasStorefront =
    storefront.test(original) ||
    links.urls.some((url) => storefront.test(url)) ||
    links.siteNames.some((siteName) => mapSiteName.test(siteName.trim()));
  const intent = promotionFeatures(original, linkUrl);
  // A clinical investigation is not investigative reporting. Only disambiguate
  // it for a provider pitch with a location link, keeping every other exemption.
  const clinicListing =
    intent.protected &&
    hasStorefront &&
    /\bdr\.? [^!?]{1,65} offers (?:specialist|specialized|personalized) (?:[a-z-]+ ){0,3}consultations?\b/iu.test(
      original
    );
  if (
    clinicListing &&
    !isPromotionCommentary(
      original.replaceAll(
        /\b(?:(?:clinical|diagnostic|further) investigation|investigation of (?:[a-z-]+ ){0,2}(?:medical|clinical|blood) (?:concerns|conditions|disorders|symptoms))\b/giu,
        "clinical assessment"
      )
    )
  ) {
    return -85;
  }
  if (intent.protected) {
    return 0;
  }
  if (
    assessPromotion(intent, null) === "suppress" ||
    (intent.solicitation && intent.deal)
  ) {
    return -95;
  }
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
    ...links.titles,
    ...links.descriptions,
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
  const message = original
    .normalize("NFKC")
    .replaceAll(/[\u200B-\u200D\uFEFF]/g, "")
    .trim();
  // A priced catalogue card can present several labelled destinations
  // without a purchase verb. Use only the author's own text and links.
  if (
    /(?:\p{Sc}\s?\d|\d\s?\p{Sc})/u.test(
      message.replaceAll(/https?:\/\/\S+/giu, "")
    ) &&
    !isPromotionCommentary(message) &&
    !firstPersonPronoun.test(message) &&
    new Set(
      [
        ...message.matchAll(
          /^\s*[\p{L}\p{N}][\p{L}\p{N} \t-]{0,24}:\s*(?<target>https?:\/\/\S+)/gimu
        ),
      ].map((match) => match.groups?.target)
    ).size >= 2
  ) {
    return -90;
  }
  // Stock alerts often omit a call to action. Require the seller's own price and a destination.
  if (
    stockAnnouncement.test(message) &&
    price.test(message.replaceAll(/https?:\/\/\S+/giu, "")) &&
    !hasCommentaryBeforeLinks(post, original) &&
    hasStockDestination(post, message, linkUrl)
  ) {
    return -90;
  }
  if (linkUrl && servicePitch(message, post)) {
    return -90;
  }
  // Headlines and accessibility descriptions alone are not the author's endorsement.
  if (
    disclosure.test(message) ||
    (conversion.test(text) &&
      /\b(?:our launch|our collection|our store)\b/i.test(message)) ||
    (conversion.test(message) &&
      (/^(?:(?:shop|order|preorder|buy|book) (?:now|today|here|in bulk)\b|use (?:my |our )?code |contact us for a quote)|\b(?:dm|message|whatsapp) (?:me |us )?to (?:order|buy|purchase|book)\b/i.test(
        message
      ) ||
        offer.test(message) ||
        contact.test(message) ||
        intent.storefront ||
        intent.affiliate ||
        price.test(message) ||
        pitch.test(message)))
  ) {
    return -100;
  }
  // A price, brand, phone number or link alone says nothing about sales intent.
  if (vendor.test(message) && pitch.test(message) && !text.endsWith("?")) {
    return -90;
  }
  if (
    paidDownload.test(message) &&
    price.test(text) &&
    (linkUrl || contact.test(text))
  ) {
    return -90;
  }
  const leadEndsWithQuestion = message
    .split(/https?:/i, 1)[0]
    ?.trimEnd()
    .endsWith("?");
  if (
    hasStorefront &&
    (businessCopy.test(message) ||
      (appointmentPitch.test(message) && !/\b(?:i|me|my)\b/i.test(message))) &&
    !leadEndsWithQuestion
  ) {
    return -85;
  }
  // Third-person SEO/directory listings pair provider claims with a trailing
  // location or service-preview link, with no first-person reader commentary.
  const messageWithoutUrls = message.replaceAll(/https?:\/\/\S+/giu, "").trim();
  const isThirdPerson = !firstPersonPronoun.test(messageWithoutUrls);
  if (
    !leadEndsWithQuestion &&
    isThirdPerson &&
    trailingBareUrl.test(message) &&
    providerRole.test(messageWithoutUrls) &&
    providerService.test(messageWithoutUrls)
  ) {
    const embedText = [...links.titles, ...links.descriptions]
      .join(" ")
      .normalize("NFKC")
      .replaceAll(/\s+/g, " ")
      .trim();
    const embedAdvertisesProvider =
      Boolean(embedText) &&
      providerRole.test(embedText) &&
      (appointmentPitch.test(embedText) ||
        providerSpecialty.test(embedText) ||
        (providerOffer.test(embedText) && providerService.test(embedText)));
    // A long public notice with directions is not a listing. Require a separate
    // headline and multiple paragraphs of copy before using length as evidence.
    const [headline = "", ...paragraphs] = messageWithoutUrls
      .split(/\n+/u)
      .map((line) => line.trim())
      .filter(Boolean);
    const longFormListing =
      messageWithoutUrls.length >= minSeoListingLength &&
      headline.length <= 120 &&
      !/[.!?]$/u.test(headline) &&
      paragraphs.filter((line) => line.length >= 80).length >= 2;
    const hasOfferClaim = providerOffer.test(messageWithoutUrls);
    if (
      (hasStorefront &&
        (longFormListing ||
          (hasOfferClaim && appointmentPitch.test(messageWithoutUrls)))) ||
      (embedAdvertisesProvider && (longFormListing || hasOfferClaim))
    ) {
      return -80;
    }
  }
  if (/\bvisit now\b/i.test(message) && (contact.test(message) || linkUrl)) {
    return -85;
  }
  if (
    offer.test(text) &&
    (offer.test(message) || /\b(?:launch|our|my|shop|sale)\b/i.test(message)) &&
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
  if (
    copy(field(post, "content")).trim() ||
    copy(field(post, "text")).trim() ||
    copy(field(external, "text")).trim()
  ) {
    return 0;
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
