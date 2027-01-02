import label500 from "./label-fonts/label-500.ttf?url";
import label600 from "./label-fonts/label-600.ttf?url";
import label700 from "./label-fonts/label-700.ttf?url";
import label800 from "./label-fonts/label-800.ttf?url";
import label850 from "./label-fonts/label-850.ttf?url";
import type { LabelFonts } from "./label-faces";

let pending: Promise<LabelFonts> | null = null;

async function read(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error("The label letters did not load");
  return new Uint8Array(await response.arrayBuffer());
}

async function readAll(): Promise<LabelFonts> {
  const [a, b, c, d, e] = await Promise.all([
    read(label500),
    read(label600),
    read(label700),
    read(label800),
    read(label850),
  ]);
  return { 500: a, 600: b, 700: c, 800: d, 850: e };
}

/** Read with the first label, once. A failed read can be tried again. */
export function loadLabelFonts(): Promise<LabelFonts> {
  pending ??= readAll().catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}
