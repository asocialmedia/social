// A link can corroborate an offer. Never fetch a destination or classify a
// publisher from its display name, a tracking parameter or a short URL alone.
const affiliateHosts = new Set([
  "awin1.com",
  "click.linksynergy.com",
  "go.skimresources.com",
  "shareasale.com",
  "anrdoezrs.net",
  "tkqlhce.com",
  "impactradius.com",
]);
const stores = new Set([
  "etsy.com",
  "gumroad.com",
  "myshopify.com",
  "shop.app",
  "shopify.com",
  "ebay.com",
  "amazon.com",
  "amazon.in",
  "amazon.co.uk",
]);
const sharedSites = new Set([
  "youtube.com",
  "youtu.be",
  "x.com",
  "instagram.com",
  "linktr.ee",
  "facebook.com",
  "bsky.app",
  "t.co",
  "bit.ly",
  "github.com",
  "reddit.com",
  "medium.com",
  "substack.com",
  "google.com",
  "maps.app.goo.gl",
]);

function matchesDomain(host: string, domains: Set<string>) {
  for (const domain of domains) {
    if (host === domain || host.endsWith(`.${domain}`)) {
      return true;
    }
  }
  return false;
}

export function promotionLinks(text: string, url?: string | null) {
  return [
    url,
    ...(text.slice(0, 4096).match(/https?:\/\/[^\s<>"']+/giu) ?? []),
  ].slice(0, 5);
}

export function promotionDestination(text: string, url?: string | null) {
  const links = promotionLinks(text, url);
  let affiliate = false;
  let storefront = false;
  let domain = "";
  for (const raw of links) {
    if (!raw) {
      continue;
    }
    try {
      const target = new URL(raw.slice(0, 2048));
      if (target.protocol !== "http:" && target.protocol !== "https:") {
        continue;
      }
      const host = target.hostname
        .toLowerCase()
        .replace(/^www\./, "")
        .replace(/\.$/, "");
      const merchant = matchesDomain(host, stores);
      const network = matchesDomain(host, affiliateHosts);
      const shared = matchesDomain(host, sharedSites);
      if (!domain && !network && !shared && !merchant) {
        domain = host;
      }
      storefront ||=
        merchant ||
        (!shared &&
          /\/(?:checkout|products?|collections|cart|shop|buy)(?:\/|$)/i.test(
            target.pathname
          ));
      affiliate ||= network;
      for (const [key, value] of target.searchParams) {
        if (
          value &&
          (/^(?:affiliate_id|affid|aff_id|affiliate|referral_code|partner_id|irclickid|awc)$/i.test(
            key
          ) ||
            (merchant && /^(?:ref|tag)$/i.test(key) && /[-_0-9]/.test(value)))
        ) {
          affiliate = true;
        }
      }
    } catch {
      // Truncated or malformed links carry no evidence.
    }
  }
  return { affiliate, storefront, domain };
}

// Exempt the speaker's own discussion even when a quote, preview, or photo
// reproduces someone else's advertisement verbatim.
const commentary =
  /\b(?:buy now[ ,]+pay later|sponsored by (?:the )?(?:government|city|university|school|department|ministry)|ad campaign|advertising (?:industry|history|research)|(?:we|i) (?:saw|found|noticed|read|heard|hate|dislike|miss|wish|wonder)|(?:consumer|product|book|film) review|(?:news|report|analysis|opinion|update):|not (?:an? )?(?:ad|sponsored|affiliated)|no affiliation|unpaid (?:review|opinion)|my (?:honest )?review|i (?:bought|paid|tried|tested|ordered|recommend|love|used|picked up)|honest opinion|out of (?:my|our) own pocket|sponsored by nobody|scam|phishing|fraud|beware|warning|don't buy|do not buy|don't click|avoid this|why (?:do|does|is|are)|should i|can anyone|does anyone|how do i|news report|according to (?:a |an |the )?(?:report|study|survey|article|investigation|sources?|officials?|police|data|research|news|filing|document|witness|regulator|court|journal|paper|ministry|agency|cdc|who|fda|analysis)\b|reported that|investigation|consumer alert|satire|parody|fundraiser|crowdfunding|mutual aid|donat(?:e|ion|ions)|charity|nonprofit|volunteer|missing person|not for sale|no es (?:un anuncio|publicidad)|sin patrocinio|aucun partenariat|keine werbung|não é publicidade)\b|不是广告|広告ではありません|विज्ञापन नहीं/iu;
export function isPromotionCommentary(text: string, businessContact = false) {
  const body = text
    .slice(0, 4096)
    .normalize("NFKC")
    .replaceAll("’", "'")
    .replaceAll(/https?:\/\/\S+/giu, "")
    .trim();
  return (
    commentary.test(body) ||
    /\b(?:reported (?:it |this |them |the (?:pitch|ad) )?as spam|(?:emergency|disaster) relief|(?:free|no[- ]cost) (?:emergency |support )?(?:services|shelter|assistance|aid) for (?:victims|those affected|survivors|[a-z-]+ survivors)|(?:open[- ]source|coding|software) tutorial)\b/iu.test(
      body
    ) ||
    (!businessContact &&
      (/\b(?:can|could|would) (?:i|we|you|they)\b(?! can\b)/i.test(body) ||
        /\b(?:where|when|how) (?:can|could|would|do|does|did|should) (?:i|we|you|they)\b/i.test(
          body
        ))) ||
    /[?？¿]\s*$/u.test(body) ||
    /["“«‘](?:shop now|buy now|order now|use (?:my )?code|#ad|sponsored by|promo code|contact us today|call us today|request a quote|we (?:provide|offer|build|develop|design) )/iu.test(
      body
    ) ||
    /\b(?:the|this|that|an) (?:ad|advertisement|banner|coupon|commercial|slogan|promo code|discount code) (?:says|said|reads|is|was|for|from|shows|claims|promises|didn't|doesn't)\b/i.test(
      body
    )
  );
}

export interface PromotionModel {
  commercial: number;
  solicitation: number;
  editorial: number;
  creative: number;
}
export function promotionModel(value: unknown): PromotionModel | null {
  if (!value || typeof value !== "object") {
    return null;
  }
  const read = (name: string) => {
    const v: unknown = Reflect.get(value, name);
    return typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 1
      ? v
      : null;
  };
  const commercial = read("commercial");
  const solicitation = read("solicitation");
  const editorial = read("editorial");
  const creative = read("creative");
  if (
    commercial === null ||
    solicitation === null ||
    editorial === null ||
    creative === null
  ) {
    return null;
  }
  return { commercial, solicitation, editorial, creative };
}

export function promotionFeatures(
  text: string,
  url?: string | null,
  hasImage = false
) {
  const clean = text
    .slice(0, 4096)
    .normalize("NFKC")
    .replaceAll(/[\u200B-\u200D\uFEFF]/g, "")
    .replaceAll(/\s+/g, " ")
    .trim();
  const destination = promotionDestination(clean, url);
  const body = clean.replaceAll(/https?:\/\/\S+/giu, "");
  // Distinguish a business asking for leads from a reader discussing its work.
  const quoteRequest =
    Boolean(destination.domain) &&
    /\b(?:get|request|contact us (?:today )?for) (?:a |your )?(?:(?:free|personali[sz]ed) quote(?: today)?|quote today)[.! ]*$/iu.test(
      body.trim()
    ) &&
    /\b(?:services|professional|affordable|our team|bookings|pricing)\b/iu.test(
      body
    );
  const businessContact =
    Boolean(destination.domain) &&
    (/\bcontact us today\b/i.test(body) ||
      (/\bwe (?:help|build|provide|offer)\b/i.test(body) &&
        /\b(?:email|phone):/i.test(body) &&
        /\bwebsite:/i.test(body)));
  const shopListing = /\bin (?:my|our) shop now[!.]*$/i.test(body.trim());
  const pricedListing =
    /^(?:now )?available for (?:[$£€₹]|USD )\d[\d.,]* (?:and |with )?free shipping\b/i.test(
      body
    );
  const solicitation =
    pricedListing ||
    businessContact ||
    quoteRequest ||
    /\b(?:shop now|buy now|order now|grab yours|claim your|redeem|sign up today|subscribe now|limited slots|use my link|link in (?:my |our )?bio|book (?:your|an?) (?:appointment|consultation)|order via|dm (?:me |us )?for|shop (?:our|the)|secure yours|contact us|request (?:a )?quote|reserve yours|apply code|order yours|join (?:us )?today|available now|available at|compra ahora|compre agora|commandez maintenant|jetzt kaufen|acquista ora|haz tu pedido|commande[z]? ici|beli sekarang)\b|अभी खरीदें|अभी ऑर्डर करें|今すぐ購入|立即购买|立即購買|지금 구매|اشتر الآن/iu.test(
      body
    );
  const deal =
    /(?:\d{1,3}\s*%\s*(?:off|discount|de descuento|de desconto|de réduction|rabatt|छूट|割引|할인)|\b(?:free shipping|cashback|limited time|exclusive offer|exclusive deal|free trial|while stocks last|descuento|oferta especial|livraison gratuite|envío gratis|versandkostenfrei)\b|限时优惠|送料無料|خصم)/iu.test(
      body
    );
  return {
    ...destination,
    hasImage,
    quoteRequest,
    businessContact,
    shopListing,
    solicitation,
    deal,
    protected: isPromotionCommentary(clean, businessContact),
  };
}

export interface PromotionHistory {
  repeated: boolean;
  commercialAccount: boolean;
  commercialDomain: boolean;
  dismissedCampaign: boolean;
}

// Model scores are evidence, not calibrated probabilities of a policy violation.
// Reputation and viewer preferences can only break a tie on a current offer.
export function assessPromotion(
  features: ReturnType<typeof promotionFeatures>,
  model: PromotionModel | null,
  history?: PromotionHistory
) {
  if (features.protected || (model && model.editorial >= 0.25)) {
    return "keep";
  }
  if (features.quoteRequest) {
    return "suppress";
  }
  if (
    model &&
    model.editorial <= 0.07 &&
    model.commercial >= 0.9 &&
    ((features.businessContact && model.solicitation >= 0.9) ||
      (features.shopListing && model.solicitation >= 0.75))
  ) {
    return "suppress";
  }
  const pitch = features.solicitation || features.deal;
  const link = features.affiliate || features.storefront;
  if (
    model &&
    model.editorial <= 0.08 &&
    model.commercial >= 0.97 &&
    model.solicitation >= 0.93 &&
    (pitch || link || (features.hasImage && model.creative >= 0.97))
  ) {
    return "suppress";
  }
  if (pitch && features.affiliate && (features.deal || features.storefront)) {
    return "suppress";
  }
  if (
    pitch &&
    history?.repeated &&
    (history.commercialAccount ||
      history.commercialDomain ||
      history.dismissedCampaign) &&
    (link ||
      (model &&
        model.commercial >= 0.9 &&
        model.solicitation >= 0.8 &&
        model.editorial < 0.1))
  ) {
    return "demote";
  }
  return "keep";
}
