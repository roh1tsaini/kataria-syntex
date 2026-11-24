/**
 * User-visible copy for the public Kataria Syntex website.
 * Single source for page headings, body text, form labels, errors and metadata.
 */

import { COMPANY_DETAILS } from "@kataria-syntex/shared";

/** The year the business started; every "since" line derives from it. */
const established = COMPANY_DETAILS.established;

/** Whole years in the trade at `now`, derived from the established year. */
export function tradeYears(now: Date = new Date()): number {
  return now.getFullYear() - established;
}

export function yearsInTrade(years: number): string {
  return `${years} years in the yarn trade`;
}

export const copy = {
  meta: {
    siteDescription:
      "Kataria Syntex trades cotton, polyester and dyed yarn from Surat and arranges shade dyeing through job work. Send your requirement for a direct quote.",
    home: {
      title: "Kataria Syntex, Yarn Trading and Dyeing in Surat",
      description: `Cotton, polyester and dyed yarn traded from Surat since ${established}, with shade dyeing through partner dye houses. Send your requirement for a direct quote.`,
    },
    products: {
      title: "Yarn Range",
      description:
        "Combed and carded cotton, polyester spun, polyester DTY and dyed yarns from Kataria Syntex in Surat. Check specifications and send a requirement.",
    },
    shadeCard: {
      title: "Shade Card",
      description:
        "Browse dyed yarn shades from the Kataria Syntex RAJ shade card. Search by shade code and request a card shade or custom lab dip.",
    },
    about: {
      title: "About",
      description: `Kataria Syntex has traded yarn from Surat, Gujarat since ${established}, supplying cotton, polyester and job-work dyed yarn directly to textile buyers.`,
    },
    contact: {
      title: "Contact",
      description:
        "Send a yarn requirement to Kataria Syntex in Surat by form, phone, WhatsApp or email for direct rates and dispatch details.",
    },
    links: {
      title: "Links and Contact",
      description:
        "Direct contact links for Kataria Syntex in Surat: phone, WhatsApp, email, website and map directions.",
    },
    notFound: {
      title: "Page Not Found",
      description:
        "The page you requested on Kataria Syntex could not be found.",
    },
  },
  nav: {
    products: "Yarns",
    shadeCard: "Shade card",
    about: "About",
    contact: "Contact",
    cta: "Send a requirement",
    menuOpen: "Open menu",
    menuClose: "Close menu",
    skipLink: "Skip to content",
    homeLabel: "Kataria Syntex home",
    label: "Main",
    menuTitle: "Menu",
    visitingCard: "Visiting card",
  },
  footer: {
    summary: `Yarn trading and job-work dyeing from Surat, Gujarat, since ${established}. Direct quotes for cotton, polyester and dyed yarn.`,
    pagesHeading: "Pages",
    contactHeading: "Contact",
    hoursHeading: "Desk hours",
    hoursNote: "India time (IST)",
    callLabel: "Call",
    whatsappLabel: "WhatsApp",
    emailLabel: "Email",
    tradeLabel: "Trade",
    tradeValue: "Yarn trading and dyeing through job work",
    baseLabel: "Based in",
    sinceLabel: "In the trade since",
    rights: "All rights reserved.",
  },
  home: {
    hero: {
      /** One h1, set on three lines. */
      headingLines: ["Yarn trading", "and dyeing", "from Surat"],
      lede: "Cotton, polyester and dyed yarn traded from our Surat desk, with shade dyeing arranged through partner dye houses. Send your requirement for a direct quote.",
      primaryCta: "Send a requirement",
      secondaryCta: "See the yarn range",
    },
    services: {
      heading: "Ready yarn, or dyed to your shade",
      intro:
        "Supplied from our Surat desk for weavers, knitters, fabric makers and traders.",
      trading: {
        title: "Yarn trading",
        body: "Raw white and dyed cotton and polyester yarns, quoted against your count, denier and lot size. Tell us what you need and our desk replies by phone, WhatsApp or email.",
        link: "See the yarn range",
      },
      dyeing: {
        title: "Dyeing through job work",
        body: "We arrange shade dyeing at partner dye houses through job work. Pick a code from our shade card, or send a swatch for lab-dip matching before bulk dyeing.",
        link: "Browse the shade card",
        swatchNote: "One shade at three depths, each with its own code.",
      },
    },
    range: {
      heading: "Cotton, polyester and dyed yarns",
      intro:
        "Check counts, deniers, spinning types and packing across six yarn lines. Every order is quoted against your specification.",
      cta: "See the yarn range",
      groups: {
        Cotton: "Combed and carded cotton for weaving and knitting.",
        Polyester:
          "Spun and draw-textured polyester for woven and knit fabric.",
        Dyed: "Cotton and polyester, package-dyed to your shade code.",
      },
      groupSuffix: "yarn",
    },
    howItWorks: {
      heading: "From requirement to dispatch",
      intro: "Three steps, handled directly by our Surat desk.",
      steps: [
        {
          title: "Send your requirement",
          body: "Share the yarn type, count or denier, shade code, quantity and delivery city by form, phone or WhatsApp.",
        },
        {
          title: "Get a direct quote",
          body: "Our desk checks stock and partner dye-house schedules, then sends rates, packing details and expected dispatch timing.",
        },
        {
          title: "Confirm and dispatch",
          body: "Once you approve the rate and any lab dip, we confirm the lot and coordinate dispatch from Surat.",
        },
      ],
    },
    shades: {
      heading: "Pick a shade by code",
      body: "Browse dyed yarn shades from our printed RAJ shade card. Select a code to carry it into your requirement, or ask for a custom lab dip.",
      cta: "Browse the shade card",
      wallLabel: "Shades from the card",
      hint: "Hover or tap a shade to read its code.",
      tileLabel: (code: string, name: string) => `Shade ${code}, ${name}`,
      selectedLabel: "Selected shade",
      useShade: "Use this shade",
      openInCard: "Open in shade card",
    },
    closing: {
      heading: "Tell us the yarn you need",
      body: "No online cart or fixed rate list. Send the yarn, shade and quantity, and deal directly with our Surat desk.",
      cta: "Send a requirement",
      callLabel: "Call the desk",
      whatsappLabel: "Message on WhatsApp",
    },
  },
  about: {
    /** One h1, set on two lines. */
    headingLines: ["Yarn from Surat", `since ${established}`],
    lede: "Kataria Syntex trades cotton, polyester and dyed yarn for weavers, knitters, fabric makers and traders. Every order is quoted and coordinated from our Surat desk.",
    railCaption: "One strand for each year in the trade.",
    trade: {
      heading: "What we trade",
      body: "Six yarn lines across cotton and polyester, raw white or dyed. Share your count or denier, lot size and delivery city for a direct quote.",
      link: "See the yarn range",
    },
    dyeing: {
      heading: "Dyed through job work",
      body: "We do not run a spinning mill or dyeing plant. We arrange shade dyeing at partner dye houses against a RAJ shade card code or your physical sample, with lab-dip approval before the bulk lot.",
      stagesLabel: "From shade code to bulk lot",
      stages: ["Shade code", "Lab dip for approval", "Bulk lot"],
      link: "Browse the shade card",
    },
    quotes: {
      heading: "Direct quotes, no public rate list",
      body: "Yarn rates move with count, shade and lot size, so we quote each requirement directly by phone, WhatsApp or email.",
      notOfferedLabel: "Not on this website",
      notOffered: ["Cart", "Checkout", "Rate list"],
      offered: "A direct quote",
    },
    facts: {
      label: "Company facts",
      started: "Started",
      years: "Years in the trade",
      base: "Based in",
      work: "Work",
      workValue: "Yarn trading and dyeing through job work",
    },
    closing: {
      heading: "Speak with our Surat desk",
      body: "Send the yarn, count or denier, shade and quantity. We reply with rates and dispatch timing.",
      cta: "Send a requirement",
    },
  },
  products: {
    heading: "Yarn range",
    lede: "Cotton, polyester and dyed yarns traded from Surat. Each line lists its counts, deniers and packing, and is quoted against your requirement.",
    filterLabel: "Filter by yarn type",
    allLabel: "All yarns",
    resultCount: (count: number) =>
      `${count} ${count === 1 ? "yarn" : "yarns"} shown`,
    yarnCount: (count: number) => `${count} ${count === 1 ? "yarn" : "yarns"}`,
    groupSuffix: "yarn",
    groups: {
      Cotton:
        "Combed and carded cotton, raw white or ready for dyeing, for weaving and knitting.",
      Polyester:
        "Spun and draw-textured polyester for hard-wearing woven fabric and stretch knits.",
      Dyed: "Cotton and polyester dyed through job work to a code from our shade card.",
    },
    shadeStrip: "Dyed to a code from our shade card",
    shadeStripLink: "Browse the shade card",
    inquireCta: "Send a requirement",
    colorNote:
      "Photos show general yarn form only and are not color-accurate shade samples.",
    closing: {
      heading: "Ask about another yarn",
      body: "Send the fiber, count or denier, shade and quantity. Our desk checks supply and replies with a direct quote.",
      cta: "Send a requirement",
    },
    detail: {
      backLink: "Back to yarn range",
      specsHeading: "Specifications",
      labelMaker: "Traded by",
      applicationsHeading: "Common uses",
      inquireHeading: "Request a quote for this yarn",
      inquireBody:
        "Share your count or denier, shade code, quantity and delivery city. Our desk replies with rates and dispatch timing.",
      shadesHeading: "Dyed to your shade code",
      shadesBody:
        "Pick a code from our shade card, or send a swatch for lab-dip matching before bulk dyeing.",
      matchShadeCta: "Browse the shade card",
      otherHeading: "Other yarns in the range",
    },
  },
  shadeCard: {
    heading: "Dyed yarn shade card",
    lede: "Every shade from our printed RAJ shade card, indexed by code. Select a shade to carry its code into your requirement.",
    cardName: "RAJ shade card",
    cardSummary: (shadeCount: number, pageCount: number) =>
      `${shadeCount} shades across ${pageCount} card pages`,
    hint: "Hover to preview a shade. Tap or use arrow keys to select.",
    screenColorNote:
      "Screen colors are for reference only. Dye lots are matched against physical lab dips and the printed shade card.",
    emptyState:
      "No shade matches that search. Check the code on your printed card, or send a requirement for a custom lab dip.",
    clearSearch: "Clear search",
    selectHint: "Select a shade to carry its code into your requirement.",
    selectedLabel: "Selected shade",
    previewLabel: "Preview",
    tileLabel: (code: string, name: string) => `Shade ${code}, ${name}`,
    pageLabel: "Card page",
    threadLabel: "Thread",
    solidThread: "Single color",
    melangeThread: (count: number) => `Melange, ${count} colors`,
    inquireCta: "Send a requirement",
    filterLabel: "Filter by card page",
    allPagesLabel: "All pages",
    pagePrefix: "Page",
    searchLabel: "Search by shade code or color",
    searchPlaceholder: "For example 88L or blue",
    gridLabel: "Shades",
    resultCount: (count: number) =>
      `${count} ${count === 1 ? "shade" : "shades"} shown`,
    customShadeCta: "Request a custom shade",
  },
  contact: {
    heading: "Send a yarn requirement",
    lede: "Share the yarn, count or denier, shade and quantity you need. Our Surat desk replies by phone, WhatsApp or email.",
    form: {
      fields: {
        name: {
          label: "Your name",
          error: "Enter your name using at least 2 characters.",
        },
        company: {
          label: "Company name",
          hint: "Optional.",
          error: "Company name must be 160 characters or fewer.",
        },
        email: {
          label: "Email address",
          error: "Enter a valid email address so we can reply.",
        },
        phone: {
          label: "Phone or WhatsApp",
          hint: "Optional. Include country code if outside India.",
          error: "Phone number must be 40 characters or fewer.",
        },
        country: {
          label: "Delivery location",
          hint: "Optional. City or state for dispatch.",
          error: "Delivery location must be 80 characters or fewer.",
        },
        product: {
          label: "Yarn type",
          hint: "Optional. Pick from the range or leave blank.",
          error: "Yarn type must be 120 characters or fewer.",
        },
        shade: {
          label: "Shade code",
          hint: "Optional. For example 88L from the shade card.",
          error: "Shade code must be 40 characters or fewer.",
        },
        quantity: {
          label: "Quantity",
          hint: "Optional. For example 500 kg.",
          error: "Quantity must be 120 characters or fewer.",
        },
        message: {
          label: "Requirement details",
          hint: "Count or denier, end use and needed dispatch timing. Drafts save on this device.",
          error: "Add at least 10 characters about your yarn requirement.",
        },
        website: {
          label: "Website",
          error: "Leave this field blank.",
        },
      },
      slipHeading: "Requirement slip",
      slipTo: "To the Kataria Syntex desk, Surat",
      buyerGroup: "From",
      yarnGroup: "Yarn details",
      sampleLabel: "Shade sample",
      sampleNone:
        "No shade picked yet. Enter a code, or pick one from the card.",
      sampleUnknown: "Code not on the online card. Our desk will check it.",
      samplePage: (page: number) => `Card page ${page}`,
      samplePick: "Pick from shade card",
      sampleChange: "Change shade",
      productPlaceholder: "Select a yarn",
      productOtherOption: "Other or not sure",
      submit: "Send requirement",
      sending: "Sending requirement",
      successHeading: "Requirement received",
      successBody:
        "Our Surat desk has your requirement and will reply by phone, WhatsApp or email. For urgent orders, call or message us on WhatsApp.",
      sendAnother: "Send another requirement",
      errorHeading: "Could not send requirement",
      errorBody:
        "Your requirement was not sent. Try again, or reach our desk by phone or WhatsApp.",
      retry: "Try again",
      privacyNote:
        "We use these details only to quote and follow up on your yarn requirement.",
      securityCheckRequired: "Complete the security check before sending.",
      securityCheckUnavailable:
        "The security check is unavailable right now. Reach our desk by phone or WhatsApp instead.",
      securityCheckFailed:
        "The security check did not pass. Complete it again and resend.",
      rateLimited:
        "Several requirements were sent from this connection in the last 15 minutes. Wait a few minutes, or reach our desk by phone or WhatsApp.",
      fixFields: "Check the highlighted fields.",
      tooLong:
        "This requirement is too long to send. Shorten the details, or reach our desk by phone or WhatsApp.",
      networkError:
        "Connection failed. Check your network and try again, or message us on WhatsApp.",
      securityCheckRetry: "Try the check again",
      noScriptHeading: "This form needs JavaScript",
      noScriptBody:
        "Send the requirement to our desk by phone or WhatsApp and we will quote directly.",
      noScriptCall: "Call the desk",
      noScriptWhatsapp: "Message on WhatsApp",
    },
    details: {
      heading: "Direct desk contact",
      phone: "Phone",
      whatsapp: "WhatsApp",
      email: "Email",
      address: "Address",
      hoursHeading: "Desk hours (IST)",
      checkingHours: "Checking hours",
      mapTitle: "Map of Kataria Syntex in Surat, Gujarat",
      mapLink: "Open in Maps",
    },
  },
  links: {
    heading: "Kataria Syntex",
    summary: "Yarn trading and dyeing through job work",
    actionsLabel: "Contact Kataria Syntex",
    hoursHeading: "Desk hours (IST)",
    sinceLabel: "In the trade since",
    saveContact: "Save contact",
    website: "Visit website",
    whatsapp: "Message on WhatsApp",
    call: "Call the desk",
    email: "Send an email",
    map: "Open in Maps",
    checkingHours: "Checking hours",
  },
  hours: {
    openUntil: (time: string) => `Open now, until ${time}`,
    opensToday: (time: string) => `Closed, opens at ${time}`,
    opensTomorrow: (time: string) => `Closed, opens tomorrow at ${time}`,
    opensOn: (day: string, time: string) => `Closed, opens ${day} at ${time}`,
    closed: "Closed",
  },
  notFound: {
    code: "Error 404",
    heading: "The thread breaks here",
    body: "This page does not exist, or the link is old or mistyped. Pick up the thread from one of these pages.",
    cta: "Go to home page",
    linksLabel: "Other pages",
  },
  errors: {
    routeLabel: "Loading error",
    routeHeading: "This page got tangled",
    routeBody:
      "Something interrupted loading. Try again, or go back to the home page.",
    retry: "Try again",
    homeCta: "Go to home page",
  },
} as const;
