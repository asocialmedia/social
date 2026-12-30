import { siteRouteInventory } from "./site-route-inventory";

export async function routeMatrix() {
  const web = await siteRouteInventory(".");
  const entries = web.map(({ route, file }) => ({
    platform: "web",
    route,
    file,
  }));
  const root = "apps/mobile/src/app";
  for await (const file of new Bun.Glob("**/*.tsx").scan({
    cwd: root,
    onlyFiles: true,
  })) {
    if (/(?:^|\/)(?:_layout|\+native-intent)\.|\.(?:test|spec)\./u.test(file))
      continue;
    const segments = file
      .replace(/\.tsx$/u, "")
      .split("/")
      .filter((part) => !/^\(.+\)$/u.test(part));
    if (segments.at(-1) === "index") segments.pop();
    entries.push({
      platform: "mobile",
      route: "/" + segments.join("/"),
      file: root + "/" + file,
    });
  }
  return entries
    .toSorted((a, b) => a.file.localeCompare(b.file))
    .map((entry) => {
      const dynamic = entry.route.includes("[");
      return {
        ...entry,
        dynamic,
        cases: dynamic
          ? ["success", "unavailable", "denied", "expired"]
          : ["direct"],
        before: null,
        after: null,
        status: "unmeasured",
      };
    });
}
if (import.meta.main) console.log(JSON.stringify(await routeMatrix(), null, 2));
