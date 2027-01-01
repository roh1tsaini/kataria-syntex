import FoxitDingbats from "pdfjs-dist/standard_fonts/FoxitDingbats.pfb?url";
import FoxitFixed from "pdfjs-dist/standard_fonts/FoxitFixed.pfb?url";
import FoxitFixedBold from "pdfjs-dist/standard_fonts/FoxitFixedBold.pfb?url";
import FoxitFixedBoldItalic from "pdfjs-dist/standard_fonts/FoxitFixedBoldItalic.pfb?url";
import FoxitFixedItalic from "pdfjs-dist/standard_fonts/FoxitFixedItalic.pfb?url";
import FoxitSerif from "pdfjs-dist/standard_fonts/FoxitSerif.pfb?url";
import FoxitSerifBold from "pdfjs-dist/standard_fonts/FoxitSerifBold.pfb?url";
import FoxitSerifBoldItalic from "pdfjs-dist/standard_fonts/FoxitSerifBoldItalic.pfb?url";
import FoxitSerifItalic from "pdfjs-dist/standard_fonts/FoxitSerifItalic.pfb?url";
import FoxitSymbol from "pdfjs-dist/standard_fonts/FoxitSymbol.pfb?url";
import LiberationSansBold from "pdfjs-dist/standard_fonts/LiberationSans-Bold.ttf?url";
import LiberationSansBoldItalic from "pdfjs-dist/standard_fonts/LiberationSans-BoldItalic.ttf?url";
import LiberationSansItalic from "pdfjs-dist/standard_fonts/LiberationSans-Italic.ttf?url";
import LiberationSansRegular from "pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf?url";

/**
 * The letters for the 14 fonts a PDF may name without carrying them, such as
 * Helvetica and Times. The reader asks for a file name, and the build serves
 * each one under its own hashed name. A file loads only when a PDF needs it.
 */
export const STANDARD_FONTS: Readonly<Record<string, string>> = {
  "FoxitDingbats.pfb": FoxitDingbats,
  "FoxitFixed.pfb": FoxitFixed,
  "FoxitFixedBold.pfb": FoxitFixedBold,
  "FoxitFixedBoldItalic.pfb": FoxitFixedBoldItalic,
  "FoxitFixedItalic.pfb": FoxitFixedItalic,
  "FoxitSerif.pfb": FoxitSerif,
  "FoxitSerifBold.pfb": FoxitSerifBold,
  "FoxitSerifBoldItalic.pfb": FoxitSerifBoldItalic,
  "FoxitSerifItalic.pfb": FoxitSerifItalic,
  "FoxitSymbol.pfb": FoxitSymbol,
  "LiberationSans-Bold.ttf": LiberationSansBold,
  "LiberationSans-BoldItalic.ttf": LiberationSansBoldItalic,
  "LiberationSans-Italic.ttf": LiberationSansItalic,
  "LiberationSans-Regular.ttf": LiberationSansRegular,
};
