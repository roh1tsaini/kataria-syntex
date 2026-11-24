/**
 * Visible copy for the document controls: paper size, zoom, the options sheet
 * and the print notes. Plain English; the contract is `APP.md` Section 7.
 */
export const documentCopy = {
  options: {
    open: "Document options",
    title: "Document options",
    close: "Close document options",
    done: "Done",
    summaryLine: "Change",
  },
  rows: {
    label: "Rows",
  },
  paper: {
    label: "Paper size",
    a5: "A5",
    a4: "A4",
    a5Note: "Prints as original and duplicate on two A5 pages.",
    a4Note:
      "Prints the original and duplicate on one A4 sheet, with a cut line between them.",
    duplicateHere: "Duplicate copy prints here",
  },
  zoom: {
    label: "Zoom",
    zoomIn: "Zoom in",
    zoomOut: "Zoom out",
    fit: "Fit width",
    actual: "100%",
    level: "Zoom level",
    phoneHint: "Pinch the page or use these buttons to zoom.",
    printedOnly: "Zoom applies to the printed copy.",
  },
  actions: {
    printShort: "Print",
    printRest: " or save PDF",
  },
} as const;
