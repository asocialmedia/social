export const urls = {
  guardian: "https://www.theguardian.com/world/rss",
  toi: "https://timesofindia.indiatimes.com/rssfeedstopstories.cms",
  verge: "https://www.theverge.com/rss/index.xml",
  wired: "https://www.wired.com/feed/rss",
  insider: "https://feeds.businessinsider.com/custom/all",
  wsj: "https://feeds.content.dowjones.io/public/rss/RSSMarketsMain",
  ign: "https://feeds.feedburner.com/ign/articles",
  animecorner: "https://animecorner.me/feed/",
  anitrendz: "https://anitrendz.net/news/feed/",
  anime: "https://www.animenewsnetwork.com/news/rss.xml?ann-edition=us",
  eurogamer: "https://www.eurogamer.net/feed",
  variety: "https://variety.com/feed/",
  atlantic: "https://www.theatlantic.com/feed/all/",
  bbc: "https://feeds.bbci.co.uk/news/world/rss.xml",
  nasa: "https://www.nasa.gov/feed/",
  science: "https://www.sciencedaily.com/rss/all.xml",
  lobsters: "https://lobste.rs/rss",
  hackernews: "https://hnrss.org/frontpage",
  arstechnica: "https://feeds.arstechnica.com/arstechnica/index",
  mittech: "https://www.technologyreview.com/feed/",
  quanta: "https://www.quantamagazine.org/feed/",
  dezeen: "https://www.dezeen.com/feed/",
  colossal: "https://www.thisiscolossal.com/feed/",
  pitchfork: "https://pitchfork.com/feed/feed-news/rss",
  bandcamp: "https://daily.bandcamp.com/feed",
  lithub: "https://lithub.com/feed/",
  aeon: "https://aeon.co/feed.rss",
  atlasobscura: "https://www.atlasobscura.com/feeds/latest",
  thehindu: "https://www.thehindu.com/news/national/feeder/default.rss",
  npr: "https://feeds.npr.org/1001/rss.xml",
  grist: "https://grist.org/feed/",
  petapixel: "https://petapixel.com/feed/",
  krebs: "https://krebsonsecurity.com/feed/",
  bbcsport: "https://feeds.bbci.co.uk/sport/rss.xml",
};

export async function readXml(response: Response) {
  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error("Empty feed");
  }
  const decoder = new TextDecoder();
  let xml = "";
  let bytes = 0;
  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- Read sequentially so the byte limit applies before buffering more data.
    const chunk = await reader.read();
    if (chunk.done) {
      return xml + decoder.decode();
    }
    bytes += chunk.value.length;
    if (bytes > 3_000_000) {
      reader.cancel().catch(() => null);
      throw new Error("Oversized feed");
    }
    xml += decoder.decode(chunk.value, { stream: true });
  }
}
