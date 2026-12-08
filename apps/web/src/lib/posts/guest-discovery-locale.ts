import { discoveryLocaleSchema } from "@asm/protocols/discovery";

export function guestDiscoveryLocale(
  languageHeader: string | null,
  country: string | null
) {
  const candidate =
    languageHeader?.split(",")[0]?.split(";")[0]?.trim() ?? "en";
  const parsed = discoveryLocaleSchema.safeParse(candidate);
  const locale = parsed.success && parsed.data !== "all" ? parsed.data : "en";
  const region = country?.toUpperCase();
  return region && /^[A-Z]{2}$/.test(region) && region !== "XX"
    ? `${locale.split("-")[0]}-${region}`
    : locale;
}
