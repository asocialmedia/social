import type { Outlet } from "./stories";

// These section feeds supplement each publisher's main edition. Only publisher
// metadata can supply a story tag, even when the feed name describes a topic.
export const sections: Partial<Record<Outlet, string[]>> = {
  bbc: [
    "technology",
    "science_and_environment",
    "business",
    "health",
    "entertainment_and_arts",
    "uk",
  ].map((section) => `https://feeds.bbci.co.uk/news/${section}/rss.xml`),
  guardian: [
    "science",
    "games",
    "music",
    "books",
    "uk/technology",
    "uk/business",
    "uk/culture",
    "uk/environment",
    "uk/sport",
    "uk/film",
    "culture/anime",
    "books/manga",
    "film/animation",
    "science/space",
  ].map((section) => `https://www.theguardian.com/${section}/rss`),
  anime: ["review", "feature", "interest"].map(
    (section) =>
      `https://www.animenewsnetwork.com/${section}/rss.xml?ann-edition=us`
  ),
  eurogamer: ["news", "reviews"].map(
    (section) => `https://www.eurogamer.net/feed/${section}`
  ),
  nasa: [
    "https://science.nasa.gov/feed/",
    ...["humans-in-space", "technology", "aeronautics"].map(
      (section) => `https://www.nasa.gov/${section}/feed/`
    ),
  ],
  science: [
    "health_medicine",
    "mind_brain",
    "plants_animals",
    "earth_climate",
    "space_time",
    "matter_energy",
    "computers_math",
    "fossils_ruins",
    "science_society",
  ].map((section) => `https://www.sciencedaily.com/rss/${section}.xml`),
  hackernews: ["best", "show", "ask", "newest"].map(
    (section) => `https://hnrss.org/${section}?count=100`
  ),
  variety: [
    ...["film", "tv", "music", "digital", "gaming", "awards"].map(
      (section) => `https://variety.com/v/${section}/feed/`
    ),
    "https://variety.com/t/anime/feed/",
    "https://variety.com/t/crunchyroll/feed/",
  ],
  thehindu: [
    "https://www.thehindu.com/entertainment/feeder/default.rss",
    "https://www.thehindu.com/sci-tech/technology/feeder/default.rss",
  ],
  verge: [
    "tech",
    "reviews",
    "science",
    "entertainment",
    "ai-artificial-intelligence",
  ].map((section) => `https://www.theverge.com/rss/${section}/index.xml`),
  ign: ["games-all", "reviews", "movies", "news"].map(
    (section) => `https://feeds.feedburner.com/ign/${section}`
  ),
  toi: [
    "-2128936835",
    "1898055",
    "296589292",
    "4719148",
    "2647163",
    "5880659",
  ].map(
    (section) => `https://timesofindia.indiatimes.com/rssfeeds/${section}.cms`
  ),
  wired: ["science", "business", "security", "gear", "culture"].map(
    (section) => `https://www.wired.com/feed/category/${section}/latest/rss`
  ),
  atlantic: ["technology", "science", "culture", "politics"].map(
    (section) => `https://www.theatlantic.com/feed/channel/${section}/`
  ),
};
