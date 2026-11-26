/**
 * Visible copy for the document viewer. Plain English, short sentences, no
 * marketing filler: every line either says what happened or what to do next.
 * The state wording is the contract in `APP.md` Section 7.
 */
export const copy = {
  site: {
    name: "Kataria Syntex",
    mark: "K",
    footer: "Kataria Syntex · Surat, Gujarat",
    skip: "Skip to content",
  },
  theme: {
    label: "Appearance",
    system: "System",
    light: "Light",
    dark: "Dark",
  },
  meta: {
    title: "Shared document · Kataria Syntex",
    description: "Opens a challan that Kataria Syntex staff shared as a link.",
  },
  landing: {
    heading: "Open a challan link",
    body: "This site shows challans shared by Kataria Syntex. Use the link or QR code you were given.",
  },
  loading: {
    status: "Opening the challan",
  },
  unavailable: {
    heading: "This challan is no longer available",
    body: "The link was turned off or the challan was cancelled. Ask the sender for a new link.",
    status: "This challan is no longer available",
  },
  failed: {
    heading: "Could not load the challan",
    body: "Check your connection and try again.",
    action: "Try again",
    status: "Could not load the challan",
  },
  viewer: {
    title: "Challan",
    meta: "To",
    rowsLabel: "Challan rows",
    viewsLabel: "Challan view",
    summary: "Summary",
    perBatch: "Per batch",
    details: "Details",
    printed: "Printed copy",
    print: "Print or save as PDF",
    copy: "Copy link",
    copied: "Copied",
    copyFailed: "Copy the link from the address bar.",
    printNote: "Prints as original and duplicate on two A5 pages.",
    deliveryPrintNote:
      "Prints original and duplicate side by side on an A5 landscape sheet.",
    printBlocked:
      "Printing is blocked in this browser. Open the link in a new tab and print from there.",
    paperLabel: "Challan preview",
    ready: "Challan ready",
  },
  notFound: {
    heading: "Page not found",
    body: "This site only opens challan links shared by Kataria Syntex.",
    action: "Back to the start",
  },
} as const;
