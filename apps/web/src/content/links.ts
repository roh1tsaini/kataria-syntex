import { copy } from "./copy";
import { site } from "./site";

export type CardLink = {
  label: string;
  detail: string;
  href: string;
  external: boolean;
  icon: "whatsapp" | "phone" | "mail" | "pin" | "globe";
};

/** Actions on the /links visiting card, most used first. */
export const cardLinks: CardLink[] = [
  {
    label: copy.links.whatsapp,
    detail: site.contact.whatsapp,
    href: site.contact.whatsappHref,
    external: true,
    icon: "whatsapp",
  },
  {
    label: copy.links.call,
    detail: site.contact.phone,
    href: `tel:${site.contact.phoneHref}`,
    external: false,
    icon: "phone",
  },
  {
    label: copy.links.email,
    detail: site.contact.email,
    href: `mailto:${site.contact.email}`,
    external: false,
    icon: "mail",
  },
  {
    label: copy.links.map,
    detail: site.contact.addressLines.join(", "),
    href: site.contact.mapsHref,
    external: true,
    icon: "pin",
  },
  {
    label: copy.links.website,
    detail: new URL(site.url).host,
    href: "/",
    external: false,
    icon: "globe",
  },
];

const [city = "", region = "", country = ""] = site.contact.addressLines;

/** vCard 3.0 text value: backslash, comma, semicolon and newline escaped. */
export const vCardText = (value: string) =>
  value
    .replace(/\\/g, "\\\\")
    .replace(/([,;])/g, "\\$1")
    .replace(/\n/g, "\\n");

/**
 * vCard 3.0 for the "Save contact" download, built from site.ts. `N` is
 * required by the format even when the card is a company, so the name goes
 * in the family slot and `FN` carries the display name.
 */
export const contactCard = [
  "BEGIN:VCARD",
  "VERSION:3.0",
  `N:${vCardText(site.name)};;;;`,
  `FN:${vCardText(site.name)}`,
  `ORG:${vCardText(site.name)}`,
  `TEL;TYPE=WORK,VOICE:${vCardText(site.contact.phoneHref)}`,
  `EMAIL;TYPE=WORK:${vCardText(site.contact.email)}`,
  `ADR;TYPE=WORK:;;;${vCardText(city)};${vCardText(region)};;${vCardText(country)}`,
  `URL:${vCardText(site.url)}`,
  "END:VCARD",
].join("\r\n");
