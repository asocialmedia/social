import { Buffer } from "node:buffer";
import { readFileSync, writeFileSync } from "node:fs";

import { defs, icons as baseIcons } from "./icons.json" with { type: "json" };

const icons = { ...baseIcons };
function output(name, content) {
  const file = new URL(name, import.meta.url);
  if (process.argv.includes("--check")) {
    if (readFileSync(file, "utf-8") !== content) {
      throw new Error(`Stale diagram ${name}`);
    }
  } else {
    writeFileSync(file, content);
  }
}
const colors = {
  blue: "#2278c5",
  green: "#258344",
  cyan: "#00829a",
  purple: "#7438c9",
  gray: "#526074",
  orange: "#ce6518",
  ink: "#18243a",
};
const esc = (s) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const text = (x, y, t, z = 16, c = "ink", w = "normal", a = "middle") =>
  `<text x="${x}" y="${y}" fill="${
    colors[c]
  }" font-family="Arial,sans-serif" font-size="${z}" font-weight="${
    w
  }" text-anchor="${a}">${esc(t)}</text>`;
function icon(x, y, k, c, size = 54) {
  if (!icons[k]) {
    throw new Error(k);
  }
  return `<rect x="${x - size / 2}" y="${y - size / 2}" width="${
    size
  }" height="${size}" fill="url(#${c}Gradient)"/><svg x="${
    x - size * 0.39
  }" y="${y - size * 0.39}" width="${size * 0.78}" height="${
    size * 0.78
  }" viewBox="0 0 48 48">${icons[k]}</svg>`;
}
function path(points, c = "gray", dash = false) {
  return `<polyline points="${points}" fill="none" stroke="${
    colors[c]
  }" stroke-width="1.5" stroke-linejoin="round" ${
    dash ? 'stroke-dasharray="5 4" ' : ""
  }marker-end="url(#${c}Arrow)"/>`;
}
const glyph = (d) =>
  `<g fill="none" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${
    d
  }"/></g>`;
icons.person = glyph(
  "M12 40v-4a12 8 0 0 1 24 0v4z M16 15a8 8 0 1 0 16 0a8 8 0 1 0-16 0"
);
icons.filter = glyph("M5 9h38L28 25v12l-8 4V25z M14 16h20");
icons.key = glyph(
  "M24 21a10 10 0 1 0-6 6l14 14h8v-7h-5v-5h-5z M12 13a2 2 0 1 0 4 0a2 2 0 1 0-4 0"
);
icons.rank = glyph(
  "M7 10h26v5H7z M7 22h19v5H7z M7 34h12v5H7z M38 39V19m-5 6 5-6 5 6"
);
icons.feed = glyph("M9 6h30v36H9z M14 12h8m-8 6h20m-20 6h20M9 29h30m-25 6h16");
icons.merge = glyph(
  "M5 9h7c9 0 10 15 20 15h10M5 39h7c9 0 10-15 20-15M36 18l6 6-6 6"
);
icons.chat = glyph("M6 8h36v25H23l-10 8v-8H6z M13 16h22m-22 8h15");
icons.check = glyph("M24 5l16 6v12q-1 12-16 20Q9 35 8 23V11z M16 23l6 6 11-12");
icons.search = glyph("M6 19a13 13 0 1 0 26 0a13 13 0 1 0-26 0M28 28l13 13");
icons.sync = glyph(
  "M8 21a16 16 0 0 1 30-6l2 5m-10-2 10 2 1-10 M40 27A16 16 0 0 1 10 33l-2-5m10 2-10-2-1 10"
);

function draw(
  name,
  title,
  subtitle,
  groups,
  nodes,
  lines,
  labels,
  legend,
  width = 1120,
  height = 862
) {
  let body = `<rect width="${width}" height="${height}" fill="white"/>${text(
    width / 2,
    37,
    title,
    26,
    "ink",
    "bold"
  )}${text(width / 2, 62, subtitle, 15, "gray")}`;
  const elements = [];
  const files = {};
  function elem(
    type,
    x,
    y,
    elementWidth,
    elementHeight,
    strokeColor,
    extra = {}
  ) {
    const id = elements.length + 1;
    elements.push({
      type,
      id: `item${id}`,
      x,
      y,
      width: elementWidth,
      height: elementHeight,
      angle: 0,
      strokeColor,
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed: id + 111,
      version: 1,
      versionNonce: id,
      isDeleted: false,
      boundElements: [],
      updated: 1,
      link: null,
      locked: false,
      ...extra,
    });
  }
  function caption(x, y, t, z, c, w) {
    const textWidth = t.length * z * 0.56;
    elem("text", x - textWidth / 2, y - z, textWidth, z * 1.25, colors[c], {
      text: t,
      originalText: t,
      fontFamily: 2,
      fontSize: z,
      textAlign: "center",
      verticalAlign: "top",
      containerId: null,
      autoResize: true,
      lineHeight: 1.25,
    });
    return text(x, y, t, z, c, w);
  }
  caption(width / 2, 37, title, 26, "ink");
  caption(width / 2, 62, subtitle, 15, "gray");
  for (const [x, y, w, h, c, t] of groups) {
    body += `<rect x="${x}" y="${y}" width="${w}" height="${
      h
    }" fill="none" stroke="${
      colors[c]
    }" stroke-width="1.3" stroke-dasharray="4 4"/>`;
    elem("rectangle", x, y, w, h, colors[c], { strokeStyle: "dashed" });
    body += caption(x + w / 2, y + 30, t, 21, c, "bold");
  }
  for (const [p, c, d] of lines) {
    body += path(p, c, d);
    const pts = p.split(" ").map((s) => s.split(",").map(Number));
    const [[x, y]] = pts;
    const dim = (i) =>
      Math.max(...pts.map((a) => a[i])) - Math.min(...pts.map((a) => a[i]));
    elem("arrow", x, y, dim(0), dim(1), colors[c], {
      points: pts.map(([u, v]) => [u - x, v - y]),
      startArrowhead: null,
      endArrowhead: "arrow",
      startBinding: null,
      endBinding: null,
      lastCommittedPoint: null,
      elbowed: false,
      strokeStyle: d ? "dashed" : "solid",
    });
  }
  for (const [x, y, t, c] of labels) {
    const w = t.length * 7 + 12;
    body += `<rect x="${x - w / 2}" y="${y - 13}" width="${
      w
    }" height="17" fill="white"/>${caption(x, y, t, 13, c)}`;
  }
  for (const [x, y, k, c, t, sub] of nodes) {
    body +=
      icon(x, y, k, c) +
      caption(x, y + 46, t, 16, "ink", "bold") +
      caption(x, y + 64, sub, 13, "gray");
    const fileId = k.replaceAll(" ", "") + c;
    const data = `<svg xmlns="http://www.w3.org/2000/svg" width="54" height="54" viewBox="0 0 54 54">${
      defs
    }${icon(27, 27, k, c)}</svg>`;
    files[fileId] = {
      mimeType: "image/svg+xml",
      id: fileId,
      dataURL: `data:image/svg+xml;base64,${Buffer.from(data).toString("base64")}`,
      created: 1,
    };
    elem("image", x - 27, y - 27, 54, 54, "transparent", {
      fileId,
      status: "saved",
      scale: [1, 1],
    });
  }
  body += `<path d="M24 ${height - 124}H${width - 24}" stroke="#c8d5e2"/>`;
  for (const [i, [c, t, s]] of legend.entries()) {
    const y = height - 91 + 32 * i;
    body +=
      path(`30,${y - 5} 67,${y - 5}`, c, i === 2) +
      text(82, y, t, 15, c, "bold", "start") +
      text(268, y, s, 15, "gray", "normal", "start");
    const line = `${t}    ${s}`;
    elem("text", 40, y - 15, line.length * 8, 20, colors[c], {
      text: line,
      originalText: line,
      fontFamily: 2,
      fontSize: 15,
      textAlign: "left",
      verticalAlign: "top",
      containerId: null,
      autoResize: true,
      lineHeight: 1.25,
    });
  }
  const s = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${
    height
  }" role="img"><title>${esc(title)}</title>${defs}${body}</svg>`;
  output(`../${name}.svg`, s);
  output(
    `${name}.excalidraw`,
    JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "asocialmedia",
      elements,
      files,
      appState: { viewBackgroundColor: "#ffffff", gridSize: null },
    })
  );
}
icons.package = glyph(
  "M5 14L24 4l19 10v21L24 45 5 35z M5 14l19 10 19-10M24 24v21M14 9l19 10v8"
);
icons.actions = glyph(
  "M13 5a8 8 0 1 0 0 16 8 8 0 1 0 0-16 M11 9l6 4-6 4z M13 21v13h12 M34 25a9 9 0 1 0 0 18 9 9 0 1 0 0-18 M30 34l3 3 5-6"
);
const columns = [
  "Data and media",
  "Web and coordination",
  "Compute workers",
  "Optional workers",
];
const tones = ["green", "blue", "purple", "orange"];
const xs = [190, 550, 910, 1270];
const groups = (height = 870) =>
  columns.map((t, i) => [xs[i] - 159, 91, 318, height, tones[i], t]);
const branches = (y, c, back, near, far) => ({
  lines: [
    [`523,${y} 217,${y}`, c, true],
    [`577,${y} 883,${y}`, c],
    [`550,${y - 27} 550,${y - 51} 1270,${y - 51} 1270,${y - 27}`, c, true],
  ],
  labels: [
    [370, y - 9, back, c],
    [730, y - 9, near, c],
    [1078, y - 47, far, c],
  ],
});
function flow(name, title, subtitle, rows, forks, lines, labels, legend) {
  const nodes = rows.flatMap((row, j) =>
    row.map(([k, t, s], i) => [xs[i], 195 + j * 166, k, tones[i], t, s])
  );
  for (const args of forks) {
    const b = branches(...args);
    lines.push(...b.lines);
    labels.push(...b.labels);
  }
  const rank = name === "recommendation-system";
  const extra = rank
    ? [
        [110, 118, "person", "blue", "Interests", "30%"],
        [315, 118, "merge", "blue", "Following", "20%"],
        [520, 118, "sync", "orange", "Fresh posts", "15%"],
        [725, 118, "rank", "orange", "Trending", "10%"],
        [930, 118, "search", "purple", "Collaborative", "10%"],
        [1135, 118, "filter", "purple", "Exploration", "10%"],
        [1340, 118, "feed", "green", "Serendipity", "5%"],
      ]
    : [
        [190, 118, "ASM Web", "blue", "Native posts", "Web and mobile clients"],
        [
          550,
          118,
          "Bluesky Jetstream",
          "blue",
          "Bluesky",
          "Streams, public topics and clips",
        ],
        [
          910,
          118,
          "Mastodon",
          "purple",
          "Mastodon APIs",
          "Shared and editorial subjects",
        ],
        [
          1270,
          118,
          "Redis",
          "green",
          "Queue and state Redis",
          "Jobs, leases and cursors",
        ],
      ];
  const bottom = rank
    ? [
        [
          175,
          1025,
          "Redis",
          "green",
          "Served history",
          "Per viewer and surface",
        ],
        [
          550,
          1025,
          "merge",
          "blue",
          "Network mixer",
          "ASM and verified network posts",
        ],
        [
          900,
          1025,
          "feed",
          "purple",
          "For You",
          "Fresh page with visible posts",
        ],
        [
          1270,
          1025,
          "person",
          "blue",
          "Viewer feedback",
          "Signed slots and local recovery",
        ],
      ]
    : [
        [175, 1025, "RustFS", "green", "Saved feed", "Session-scoped snapshot"],
        [
          550,
          1025,
          "ASM Web",
          "orange",
          "Next.js feed API",
          "Authorize IDs and fetch details",
        ],
        [
          820,
          1025,
          "merge",
          "blue",
          "Home timeline",
          "Resume or open a fresh mix",
        ],
        [
          1075,
          1025,
          "sync",
          "purple",
          "Feed events",
          "Coalesce checks, skip seen IDs",
        ],
        [
          1310,
          1025,
          "Notification worker",
          "orange",
          "New posts pill",
          "Count down as posts appear",
        ],
      ];
  const shifted = lines.map(([p, c, d]) => [
    p
      .split(" ")
      .map((v) => {
        const [x, y] = v.split(",");
        return `${x},${+y + 150}`;
      })
      .join(" "),
    c,
    d,
  ]);
  const notes = labels.map(([x, y, t, c]) => [x, y + 150, t, c]);
  if (rank) {
    for (const [x] of extra) {
      shifted.push([
        `${x},188 ${x},213 614,213 614,298 550,298 550,318`,
        "blue",
        false,
      ]);
    }
    notes.push([831, 208, "Adjustable pool weights", "blue"]);
    shifted.push(
      ["202,1025 523,1025", "green", true],
      ["577,1025 873,1025", "blue"],
      ["927,1025 1243,1025", "blue"],
      ["1270,1095 1270,1120 175,1120 175,1095", "cyan", true]
    );
    notes.push(
      [358, 1015, "Repeat penalty", "green"],
      [725, 1015, "Balanced order", "blue"],
      [1100, 1015, "Engagement", "blue"],
      [
        725,
        1124,
        "Check retries, receipt failures and signed Gust views.",
        "cyan",
      ]
    );
  } else {
    shifted.push(
      ["550,186 550,211 414,211 414,286 538,286 538,318", "blue"],
      ["567,318 567,305 693,305 693,223 1270,223 1270,187", "green"],
      ["910,318 910,283 1040,283 1040,201 910,201 910,187", "purple"],
      ["190,186 190,207 15,207 15,843 163,843", "green"],
      ["523,1025 202,1025", "green", true],
      ["577,1025 793,1025", "blue"],
      ["847,1025 1048,1025", "cyan", true],
      ["1102,1025 1283,1025", "purple"],
      ["1310,1095 1310,1120 820,1120 820,1095", "purple", true]
    );
    notes.push(
      [795, 217, "Jobs and cursors", "green"],
      [1152, 217, "Per-origin leases", "green"],
      [366, 1015, "Save snapshot", "green"],
      [687, 1015, "Ranked pages", "blue"],
      [946, 1015, "Feed events", "cyan"],
      [1193, 1015, "Unread", "purple"],
      [1065, 1124, "Reveal posts", "purple"]
    );
  }
  shifted.push(["550,913 550,998", "blue"]);
  notes.push([550, 972, rank ? "Validated order" : "Authorized page", "blue"]);
  const serviceColors = {
    PostgreSQL: "green",
    Redis: "green",
    "Redis TLS proxy": "blue",
    "Worker link server": "purple",
    "ASM Web": "orange",
    merge: "blue",
    check: "green",
    feed: "purple",
    filter: "orange",
    rank: "orange",
  };
  const serviceNodes = nodes.map(([x, y, k, , t, sub]) => [
    x,
    y + 150,
    k,
    serviceColors[k] || "orange",
    t,
    sub,
  ]);
  draw(
    name,
    title,
    subtitle,
    groups(692).map(([x, y, ...rest]) => [x, y + 150, ...rest]),
    [...extra, ...serviceNodes, ...bottom],
    shifted,
    notes,
    legend,
    1460,
    1270
  );
}
flow(
  "recommendation-system",
  "How a recommendation page is ranked",
  "Web mixes eligible native and network posts with RSS  ·  Rust workers receive numeric features",
  [
    [
      [
        "PostgreSQL",
        "Posts and social graph",
        "Native candidates and viewer signals",
      ],
      [
        "ASM Web",
        "Web prepares candidates",
        "Caption context and profile controls",
      ],
      ["Worker link server", "Permanent ranking link", "Private tunnel to Web"],
      [
        "Worker link server",
        "Detachable ranking link",
        "Independent key · no database access",
      ],
    ],
    [
      ["merge", "Standby scheduler", "Same Redis ownership checks"],
      ["merge", "Router + primary scheduler", "Choose one available worker"],
      ["rank", "Rust recsys", "Background scoring and reranking"],
      ["rank", "Rust recsys", "Optional background capacity"],
    ],
    [
      ["Redis TLS proxy", "Queue Redis link", "Lease owner alone can publish"],
      ["rank", "Local Rust recsys", "Live ranks with local recovery"],
      ["filter", "Seven candidate pools", "Redistribute unused slots"],
      ["filter", "Same ranking policy", "Author, topic and duplicate limits"],
    ],
    [
      [
        "check",
        "Visibility and safety data",
        "Current policy from trusted storage",
      ],
      [
        "check",
        "Web validates the order",
        "Recheck visibility, safety and revisions",
      ],
      ["merge", "Ordered indices", "No post bodies or viewer identities"],
      ["merge", "Ordered indices", "Retry elsewhere if the link drops"],
    ],
  ],
  [[361, "purple", "Standby", "Prepare", "Optional ranking"]],
  [
    ["217,195 523,195", "green"],
    ["550,263 550,334", "blue"],
    ["910,263 910,334", "purple", true],
    ["1270,263 1270,334", "orange", true],
    ...xs.map((x, i) => [`${x},429 ${x},500`, tones[i]]),
    ...xs.slice(1).map((x, i) => [`${x},595 ${x},666`, tones[i + 1]]),
    ["217,693 523,693", "green"],
    ["883,693 577,693", "purple"],
    ["1243,693 1190,693 1190,635 567,635 567,666", "orange", true],
  ],
  [
    [370, 185, "Candidate data", "green"],
    [370, 683, "Recheck", "green"],
    [730, 683, "Return order", "purple"],
    [1080, 639, "Return order", "orange"],
  ],
  [
    [
      "blue",
      "External ranking",
      "Rank eligible posts and mix sources. Internal V2 can space copies on approved Home pages. Missing consent keeps control.",
    ],
    [
      "purple",
      "Background work",
      "Web refreshes graph candidates after delivery. Redis leases coalesce reads and the scheduler selects a ranking worker.",
    ],
    [
      "orange",
      "Worker loss",
      "After a live worker failure, one scheduler slot can score locally. Web checks the order and retains its own fallback.",
    ],
  ]
);
flow(
  "feed-delivery",
  "How posts reach the home feed",
  "Home combines native posts, Bluesky, Mastodon and RSS  ·  Each source can continue independently",
  [
    [
      ["Bluesky worker", "Protocols worker", "Verify arrivals and recheck IDs"],
      [
        "Protocols coordinator",
        "Protocols coordinator",
        "Verify authors on stream and refill",
      ],
      ["Bluesky worker", "Protocols worker", "Verify arrivals and recheck IDs"],
      ["Bluesky worker", "Protocols worker", "Optional reads through Data"],
    ],
    [
      [
        "Worker gateway",
        "ASM Media + gateway",
        "Check origin, media and text edits",
      ],
      [
        "Worker link server",
        "Private classifier relay",
        "Forward inference to Compute",
      ],
      ["SwiftFormer", "SwiftFormer classifier", "Preferred inference worker"],
      ["SwiftFormer", "SwiftFormer classifier", "Optional inference worker"],
    ],
    [
      ["SwiftFormer", "Local SwiftFormer", "Fallback inference on Data"],
      ["Redis", "Eligible inventory", "Check current revisions and safety"],
      ["check", "Safety verdict", "Return to the media gateway"],
      ["check", "Safety verdict", "Same policy over the optional relay"],
    ],
    [
      [
        "PostgreSQL",
        "Native posts and permissions",
        "Check access and thread reply rules",
      ],
      ["feed", "Page assembly", "Mix sources, gate internal V2"],
      ["rank", "Rust recsys", "Prepare active feeds in the background"],
      ["rank", "Rust recsys", "Optional preparation over a pinned link"],
    ],
  ],
  [[195, "blue", "Public reads", "Public reads", "Optional reads"]],
  [
    ["190,263 190,334", "green"],
    ["217,361 523,361", "cyan", true],
    ["577,361 883,361", "cyan", true],
    ["190,334 190,305 1270,305 1270,334", "cyan", true],
    ...[190, 910, 1270].map((x) => [`${x},429 ${x},500`, "cyan"]),
    ["217,527 523,527", "green"],
    ["883,527 577,527", "purple"],
    ["1243,527 1190,527 1190,469 550,469 550,500", "orange", true],
    ["550,595 550,666", "blue"],
    ["217,693 523,693", "green"],
    ["883,693 577,693", "purple"],
    ["1243,693 1190,693 1190,630 567,630 567,666", "orange", true],
  ],
  [
    [370, 351, "Inference", "cyan"],
    [730, 351, "Private link", "cyan"],
    [1075, 309, "Optional route", "cyan"],
    [370, 517, "Verdict", "green"],
    [730, 517, "Verdict", "purple"],
    [1075, 473, "Verdict", "orange"],
    [370, 683, "Visibility", "green"],
    [730, 683, "Prepared order", "purple"],
    [1082, 634, "Prepared order", "orange"],
  ],
  [
    [
      "green",
      "Media safety",
      "Reserve gallery capacity. Hide unreviewed media. Retry unconfirmed views by ID. PostgreSQL deduplicates claims.",
    ],
    [
      "blue",
      "Active feeds",
      "Home restores a 12-hour reading window. Posts and tiles confirm warm delivery for 46 min. Learning lasts 15 min.",
    ],
    [
      "orange",
      "Local checks",
      "Check V2 consent, RSS expiry and withdrawals. Web paints two rows early. Android glides over measured posts and keeps RSS slots.",
    ],
  ]
);
draw(
  "federated-communities",
  "Reading a federated community",
  "Web and mobile share a directory and discussion API  ·  Native communities remain available independently",
  [
    [25, 92, 322, 610, "green", "ASM clients"],
    [390, 92, 340, 610, "blue", "Web gateway"],
    [773, 92, 322, 610, "purple", "Public reads and media"],
  ],
  [
    [185, 197, "feed", "green", "Communities", "All, ASM or Lemmy"],
    [
      560,
      197,
      "PostgreSQL",
      "blue",
      "ASM storage",
      "Membership and private bookmarks",
    ],
    [
      185,
      380,
      "check",
      "green",
      "Federated discovery",
      "Popular and monthly active lists",
    ],
    [
      560,
      380,
      "ASM Web",
      "blue",
      "Lemmy adapter",
      "Check AP identity and viewer policy",
    ],
    [
      934,
      380,
      "Protocols coordinator",
      "purple",
      "Protocols coordinator",
      "Redis leases and per-origin limits",
    ],
    [934, 197, "feed", "purple", "Two Lemmy seeds", "Anonymous v4 or v3 reads"],
    [
      185,
      571,
      "feed",
      "green",
      "Discussion",
      "Top comments and bounded threads",
    ],
    [
      560,
      571,
      "filter",
      "blue",
      "Image proxy",
      "Queue reads and recheck the target",
    ],
    [
      934,
      571,
      "Worker gateway",
      "purple",
      "ASM Media",
      "Assess the exact JPEG by digest",
    ],
  ],
  [
    ["212,197 533,197", "green"],
    ["185,265 185,353", "green"],
    ["533,380 212,380", "blue"],
    ["560,353 560,265", "blue"],
    ["907,380 587,380", "purple"],
    ["934,265 934,353", "purple"],
    ["185,449 185,544", "green"],
    ["560,449 560,544", "blue"],
    ["587,565 907,565", "purple"],
    ["907,587 587,587", "purple", true],
    ["533,571 212,571", "blue"],
  ],
  [
    [371, 187, "ASM request", "green"],
    [370, 370, "Visible cards", "blue"],
    [560, 313, "Verified saves", "blue"],
    [747, 370, "Public records", "purple"],
    [934, 313, "Lists and details", "purple"],
    [185, 496, "Deduplicate posts", "green"],
    [560, 496, "Signed reference", "blue"],
    [747, 554, "Digest", "purple"],
    [747, 605, "Verdict", "purple"],
    [371, 561, "Safe bytes", "blue"],
  ],
  [
    [
      "green",
      "Source isolation",
      "ASM rechecks private saves. Readers can share a link or draft an ASM post. Lemmy stays read-only.",
    ],
    [
      "blue",
      "Visibility",
      "Web checks blocks, hidden targets and 18+ settings after cache reads and before serving images.",
    ],
    [
      "purple",
      "Partial results",
      "One seed can fail. Missing comments leave the post readable. Missing verdicts hide images.",
    ],
  ]
);
const lanes = (a, b, c) => [
  [28, 95, 300, 612, "green", a],
  [380, 95, 360, 612, "blue", b],
  [792, 95, 300, 612, "purple", c],
];
draw(
  "encrypted-messages",
  "Ordinary messages and historical data",
  "DM and Den history  ·  Server-assisted recovery and indexing still apply to earlier messages after private delivery starts",
  lanes("Sender’s device", "Server and storage", "Recipient’s device"),
  [
    [178, 186, "key", "purple", "Identity key", "ECDH P-256 · IndexedDB"],
    [
      178,
      325,
      "Redis TLS proxy",
      "blue",
      "Wrap the conversation root",
      "HKDF + AES-GCM per member",
    ],
    [178, 465, "key", "purple", "Message key", "HKDF with sender ID and index"],
    [
      178,
      608,
      "chat",
      "blue",
      "Encrypt the payload",
      "AES-GCM · random 12-byte IV",
    ],
    [
      560,
      186,
      "PostgreSQL",
      "green",
      "Identity store",
      "Public keys and private-key backups",
    ],
    [
      560,
      325,
      "Redis TLS proxy",
      "blue",
      "Member key wraps",
      "One encrypted root per participant",
    ],
    [466, 465, "search", "orange", "Search worker", "Decrypts for indexing"],
    [653, 465, "Redis", "green", "Redis events", "SSE after commit"],
    [
      560,
      608,
      "PostgreSQL",
      "green",
      "Message API + database",
      "Session, roster and retention",
    ],
    [
      942,
      186,
      "key",
      "purple",
      "Device identity",
      "Locally stored or recovered",
    ],
    [
      942,
      325,
      "Redis TLS proxy",
      "blue",
      "Unwrap the root",
      "Use the member wrap from the inbox",
    ],
    [
      942,
      465,
      "key",
      "purple",
      "Derive the same key",
      "Root, sender ID and index",
    ],
    [
      942,
      608,
      "chat",
      "blue",
      "Verify and decrypt",
      "Verified chat and Android previews",
    ],
  ],
  [
    ["178,254 178,298", "purple"],
    ["178,393 178,438", "purple"],
    ["178,533 178,581", "purple"],
    ["533,186 205,186", "green"],
    ["205,325 533,325", "blue"],
    ["587,325 915,325", "blue"],
    ["587,186 915,186", "purple", true],
    ["942,254 942,298", "purple"],
    ["942,393 942,438", "purple"],
    ["942,533 942,581", "purple"],
    ["205,608 533,608", "blue"],
    ["587,608 915,608", "blue"],
    ["560,581 560,554 653,554 653,532", "green"],
    ["680,465 842,465 842,587 915,587", "cyan", true],
    ["533,587 466,587 466,532", "orange"],
    ["533,204 400,204 400,465 439,465", "orange", true],
  ],
  [
    [353, 174, "Public keys", "green"],
    [750, 174, "Recovery", "purple"],
    [354, 313, "Upload wraps", "blue"],
    [755, 313, "Member wrap", "blue"],
    [355, 596, "Ciphertext + IV + index", "blue"],
    [756, 596, "History and catch-up", "blue"],
    [758, 454, "SSE", "cyan"],
  ],
  [
    [
      "blue",
      "Authentication",
      "The conversation ID, sender ID and message index are authenticated along with the encrypted payload.",
    ],
    [
      "green",
      "Access",
      "Redis fans out receipts. Web checks early events against active peers and keeps read positions across reopens.",
    ],
    [
      "purple",
      "Recovery boundary",
      "The server can recover keys for this history. Private delivery uses a separate device key and inbox.",
    ],
  ]
);
draw(
  "private-delivery",
  "Private message delivery",
  "Devices encrypt messages. Web authorizes requests. The relay stores encrypted packets.",
  lanes("Request", "ASM Web", "Result"),
  [
    [
      178,
      186,
      "key",
      "purple",
      "Device enrollment",
      "Generate keys on the device",
    ],
    [
      560,
      186,
      "Redis TLS proxy",
      "blue",
      "Check the session",
      "Forward the signed request",
    ],
    [942, 186, "key", "purple", "ASM Relay", "Register signed device keys"],
    [
      178,
      325,
      "person",
      "blue",
      "DM or Den members",
      "Approve the same active roster",
    ],
    [
      560,
      325,
      "chat",
      "blue",
      "Check all approvals",
      "Five-minute consent window",
    ],
    [
      942,
      325,
      "PostgreSQL",
      "green",
      "PostgreSQL",
      "Save the permanent delivery mode",
    ],
    [
      178,
      465,
      "chat",
      "purple",
      "Sender’s device",
      "Proteus for DMs · MLS for groups",
    ],
    [
      560,
      465,
      "Redis TLS proxy",
      "blue",
      "Check room access",
      "Verify membership and device proof",
    ],
    [
      942,
      465,
      "package",
      "green",
      "ASM Relay",
      "Encrypted packets for each device",
    ],
    [
      178,
      608,
      "actions",
      "orange",
      "Auth worker",
      "Sign a time-limited erasure request",
    ],
    [
      560,
      608,
      "PostgreSQL",
      "blue",
      "Check the deadline",
      "Require a due deletion request",
    ],
    [
      942,
      608,
      "package",
      "green",
      "ASM Relay",
      "Erase data and sign the receipt",
    ],
  ],
  [
    ["205,186 533,186", "purple"],
    ["587,186 915,186", "purple"],
    ["205,325 533,325", "blue"],
    ["587,325 915,325", "green"],
    ["205,465 533,465", "purple"],
    ["587,465 915,465", "green"],
    ["205,608 533,608", "orange"],
    ["587,608 915,608", "green"],
  ],
  [
    [368, 174, "Public keys", "purple"],
    [751, 174, "Unix socket", "purple"],
    [368, 313, "Consent", "blue"],
    [751, 313, "Unanimous approval", "green"],
    [368, 453, "Ciphertext", "purple"],
    [751, 453, "Unix socket", "green"],
    [368, 596, "HTTPS", "orange"],
    [751, 596, "Signed proof", "green"],
  ],
  [
    [
      "purple",
      "Device trust",
      "Web requests Directory proofs at device lookup. Clients verify them with the pinned signing key.",
    ],
    [
      "blue",
      "Community threads",
      "Invited members use MLS in a separate private thread. Ordinary channel history stays in place.",
    ],
    [
      "green",
      "History and deletion",
      "Earlier messages retain server recovery. Auth verifies the relay receipt before finishing account deletion.",
    ],
  ]
);
