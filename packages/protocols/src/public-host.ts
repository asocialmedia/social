// oxlint-disable no-bitwise -- IP ranges are matched by network masks.
export function isPrivateOrReservedHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[/u, "").replace(/\]$/u, "").toLowerCase();
  if (!host) {
    return true;
  }
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".home.arpa") ||
    host === "metadata.google.internal" ||
    host.endsWith(".svc") ||
    host.endsWith(".cluster.local")
  ) {
    return true;
  }
  // Strip IPv4-mapped IPv6 prefix (::ffff:127.0.0.1) before classification.
  const v4InV6 = host.match(/^::ffff:(?<ipv4>\d+\.\d+\.\d+\.\d+)$/u);
  if (v4InV6?.groups?.ipv4) {
    return isPrivateIpv4(v4InV6.groups.ipv4);
  }
  if (host.includes(":")) {
    return isPrivateIpv6(host);
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/u.test(host)) {
    return isPrivateIpv4(host);
  }
  return false;
}

function ipv4ToLong(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) {
    return null;
  }
  let value = 0;
  for (const part of parts) {
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) {
      return null;
    }
    value = value * 256 + octet;
  }
  return value;
}

function isPrivateIpv4(address: string): boolean {
  const value = ipv4ToLong(address);
  if (value === null) {
    return true; // Unparseable addresses fail closed.
  }
  const ranges: [number, number][] = [
    [0x00_00_00_00, 0xff_00_00_00], // 0.0.0.0/8 "this network"
    [0x0a_00_00_00, 0xff_00_00_00], // 10/8 private
    [0x64_40_00_00, 0xff_c0_00_00], // 100.64/10 CGNAT
    [0x7f_00_00_00, 0xff_00_00_00], // 127/8 loopback
    [0xa9_fe_00_00, 0xff_ff_00_00], // 169.254/16 link-local
    [0xac_10_00_00, 0xff_f0_00_00], // 172.16/12 private
    [0xc0_00_00_00, 0xff_ff_ff_00], // 192.0.0/24 IETF protocol assignments
    [0xc0_00_02_00, 0xff_ff_ff_00], // 192.0.2/24 TEST-NET-1
    [0xc0_58_63_00, 0xff_c0_00_00], // 192.88.99/24 6to4 relay
    [0xc0_a8_00_00, 0xff_ff_00_00], // 192.168/16 private
    [0xc6_12_00_00, 0xff_fe_00_00], // 198.18/15 benchmarking
    [0xc6_33_64_00, 0xff_ff_ff_00], // 198.51.100/24 TEST-NET-2
    [0xcb_00_71_00, 0xff_ff_ff_00], // 203.0.113/24 TEST-NET-3
    [0xe0_00_00_00, 0xf0_00_00_00], // 224/4 multicast
    [0xf0_00_00_00, 0xf0_00_00_00], // 240/4 reserved + 255.255.255.255 broadcast
  ];
  return ranges.some(
    // Bitwise ops are 32-bit signed in JS; masks above 2^31 come out
    // negative, so both sides are normalized back to unsigned.
    ([base, mask]) => (value & mask) >>> 0 === base
  );
}

// Expands an IPv6 address to eight 16-bit groups. Handles ::, embedded IPv4
// tails, and zone ids. Returns null on malformed input.
function parseIpv6Groups(side: string): number[] | null {
  if (side === "") {
    return [];
  }
  const groups: number[] = [];
  for (const group of side.split(":")) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) {
      return null;
    }
    groups.push(Number.parseInt(group, 16));
  }
  return groups;
}

function expandIpv6(address: string): number[] | null {
  const withoutZone = address.split("%")[0] ?? "";
  let value = withoutZone;
  let v4Tail: number[] | null = null;
  const v4Match = withoutZone.match(
    /^(?<head>.*:)(?<ipv4>\d+\.\d+\.\d+\.\d+)$/u
  );
  if (
    v4Match?.groups?.head !== undefined &&
    v4Match.groups.ipv4 !== undefined
  ) {
    const long = ipv4ToLong(v4Match.groups.ipv4);
    if (long === null) {
      return null;
    }
    const low16 = long % 65_536;
    const high16 = Math.floor(long / 65_536);
    v4Tail = [high16, low16];
    value = v4Match.groups.head.endsWith(":")
      ? v4Match.groups.head
      : `${v4Match.groups.head}:`;
  }
  const halves = value.split("::");
  if (halves.length > 2) {
    return null;
  }
  const head = parseIpv6Groups(halves[0] ?? "");
  const tail = parseIpv6Groups(halves[1] ?? "");
  if (head === null || tail === null) {
    return null;
  }
  const middle = v4Tail ?? [];
  if (halves.length === 2) {
    const missing = 8 - head.length - tail.length - middle.length;
    if (missing < 0) {
      return null;
    }
    const zeros = Array.from<number>({ length: missing }).fill(0);
    return [...head, ...zeros, ...middle, ...tail];
  }
  if (head.length + tail.length + middle.length !== 8) {
    return null;
  }
  return [...head, ...middle, ...tail];
}

function isPrivateIpv6(address: string): boolean {
  const groups = expandIpv6(address);
  if (!groups || groups.length !== 8) {
    return true; // Malformed addresses fail closed.
  }
  const allZeroExcept = (index: number): boolean =>
    groups.every((group, position) => position === index || group === 0);
  // ::1 loopback (any position is nonstandard; both forms covered)
  if (groups[7] === 1 && allZeroExcept(7)) {
    return true;
  }
  // Unspecified ::
  if (groups.every((group) => group === 0)) {
    return true;
  }
  const top = groups[0] ?? 0;
  // fe80::/10: top 10 bits 1111111010
  if ((top & 0xff_c0) === 0xfe_80) {
    return true;
  }
  // fc00::/7: top 7 bits 1111110
  if ((top & 0xfe_00) === 0xfc_00) {
    return true;
  }
  // ::ffff:0:0/96 handled earlier by the v4-mapped branch, but catch raw form
  if (
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    (groups[5] ?? 0) === 0xff_ff
  ) {
    return true;
  }
  // 64:ff9b::/96 well-known NAT64 - translates to IPv4 space we must treat
  // like the mapped range (the embedded v4 is checked by the caller's DNS
  // path; the literal form fails closed here).
  if (top === 0x00_64 && (groups[1] ?? 0) === 0xff_9b) {
    return true;
  }
  // 2002::/16 6to4 - embeds an IPv4 in groups 1-2; conservative reject.
  if (top === 0x20_02) {
    return true;
  }
  // Teredo 2001::/32 - conservative reject.
  if (top === 0x20_01 && (groups[1] ?? 0) === 0) {
    return true;
  }
  // documentation ranges 2001:db8::/32
  if (top === 0x20_01 && (groups[1] ?? 0) === 0x0d_b8) {
    return true;
  }
  return false;
}
