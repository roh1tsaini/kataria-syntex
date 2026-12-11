import { COMPANY_DETAILS } from "@kataria-syntex/shared/business";

// The core identity (name, tagline, established year, location, phone,
// email) comes from packages/shared, the single source of truth for
// company facts across the monorepo. Everything else lives here.
const phoneDigits = COMPANY_DETAILS.phone.replace(/\D/g, "");

const siteUrl = (
  process.env.NEXT_PUBLIC_SITE_URL ?? "https://web.katariasyntex.workers.dev"
).replace(/\/+$/, "");

/**
 * Core business information for Kataria Syntex.
 * Edit values in packages/shared; every page reads from this single source.
 */
export const site = {
  name: COMPANY_DETAILS.name,
  tagline: COMPANY_DETAILS.tagline,
  url: siteUrl,
  establishedYear: COMPANY_DETAILS.established,
  base: COMPANY_DETAILS.location,
  city: COMPANY_DETAILS.location.split(",")[0],
  contact: {
    phone: COMPANY_DETAILS.phone,
    phoneHref: `+${phoneDigits}`,
    whatsapp: COMPANY_DETAILS.phone,
    whatsappHref: `https://wa.me/${phoneDigits}`,
    email: COMPANY_DETAILS.email,
    addressLines: COMPANY_DETAILS.location.split(", "),
    mapsHref:
      "https://www.google.com/maps/search/?api=1&query=Kataria+Syntex,+Surat,+Gujarat,+India",
    mapEmbedUrl:
      "https://maps.google.com/maps?q=Kataria+Syntex,+Surat,+Gujarat,+India&output=embed",
    coords: "21.17°N 72.83°E",
  },
  hours: [
    { days: "Monday to Friday", time: "9:00 AM to 7:00 PM" },
    { days: "Saturday", time: "9:00 AM to 5:00 PM" },
    { days: "Sunday", time: "Closed" },
  ],
  /**
   * Machine-readable twin of `hours` for openStatus(): one entry per
   * weekday (index 0 = Sunday), open/close as 24h "HH:MM", null when
   * closed all day. Edit both together, because `hours` is display and this is logic.
   */
  schedule: [
    null,
    { open: "09:00", close: "19:00" },
    { open: "09:00", close: "19:00" },
    { open: "09:00", close: "19:00" },
    { open: "09:00", close: "19:00" },
    { open: "09:00", close: "19:00" },
    { open: "09:00", close: "17:00" },
  ] as const,
} as const;
