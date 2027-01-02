"""Makes the letters of the carton label PDF: src/main/lib/pdf/label-fonts/.

Run from the repository root when Inter is updated (needs fontTools and brotli):
    python3 apps/app/scripts/label-fonts.py

Each file is one weight of Inter with figures of one width. Glyph 1 is the first
letter of LETTERS, the next ones follow in order, then the shapes of CASED that
stand between capitals. `label-ink.ts` reads the files by that order.
"""
from pathlib import Path
from shutil import copy

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont, newTable
from fontTools.ttLib.tables._k_e_r_n import KernTable_format_0
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[3]
INTER = ROOT / "node_modules/@fontsource-variable/inter"
OUT = ROOT / "apps/app/src/main/lib/pdf/label-fonts"
LETTERS = (
    "".join(map(chr, range(0x20, 0x7F)))
    + "".join(chr(code) for code in range(0xA1, 0x100) if code != 0xAD)
    + "\u2013\u2014\u2018\u2019\u201a\u201c\u201d\u201e\u2022\u2026\u20ac\u2122\u0152\u0153"
)
CASED = "()-:@[]{}+*<>="
# Smaller steps than this, in units of 2048, do not show on paper.
LEAST_KERN = 8


def single(font, tag):
    table = font["GSUB"].table
    found = {}
    for record in table.FeatureList.FeatureRecord:
        if record.FeatureTag == tag:
            for index in record.Feature.LookupListIndex:
                for part in table.LookupList.Lookup[index].SubTable:
                    found.update(getattr(part, "ExtSubTable", part).mapping)
    return found


def kerning(font, glyphs):
    """Steps between neighbours, from the first rule that names both."""
    table = font["GPOS"].table
    lookups = {
        index
        for record in table.FeatureList.FeatureRecord
        if record.FeatureTag == "kern"
        for index in record.Feature.LookupListIndex
    }
    steps = {}
    for index in sorted(lookups):
        seen = set()
        for part in table.LookupList.Lookup[index].SubTable:
            part = getattr(part, "ExtSubTable", part)
            if not hasattr(part, "Coverage"):
                continue
            covered = part.Coverage.glyphs
            for left in glyphs:
                if left not in covered:
                    continue
                if part.Format == 1:
                    pairs = part.PairSet[covered.index(left)].PairValueRecord
                    values = {pair.SecondGlyph: pair.Value1 for pair in pairs}
                else:
                    row = part.Class1Record[part.ClassDef1.classDefs.get(left, 0)]
                    values = {
                        right: row.Class2Record[
                            part.ClassDef2.classDefs.get(right, 0)
                        ].Value1
                        for right in glyphs
                    }
                for right, value in values.items():
                    if right not in glyphs or (left, right) in seen:
                        continue
                    seen.add((left, right))
                    step = getattr(value, "XAdvance", 0) if value else 0
                    steps[left, right] = steps.get((left, right), 0) + step
    return {pair: step for pair, step in steps.items() if abs(step) >= LEAST_KERN}


def make(weight):
    font = TTFont(INTER / "files/inter-latin-wght-normal.woff2")
    instantiateVariableFont(font, {"wght": weight}, inplace=True)
    font.flavor = None
    cmap = font.getBestCmap()
    figures = single(font, "tnum")
    of = lambda name: figures.get(name, name)
    chosen = [of(cmap[ord(char)]) for char in LETTERS]
    chosen += [of(cmap[ord(char)] + ".case") for char in CASED]
    assert len(set(chosen)) == len(chosen)
    steps = kerning(font, set(chosen))

    source, drawn, widths = font.getGlyphSet(), {}, {}
    names = {name: f"g{index + 1}" for index, name in enumerate(chosen)}
    for name in [".notdef", *chosen]:
        # No glyph borrows from another, so the order above is all there is.
        pen = DecomposingRecordingPen(source)
        source[name].draw(pen)
        outline = TTGlyphPen(None)
        pen.replay(outline)
        glyph = outline.glyph()
        new = names.get(name, name)
        drawn[new] = glyph
        glyph.recalcBounds(None)
        widths[new] = (font["hmtx"][name][0], getattr(glyph, "xMin", 0))
    for tag in [tag for tag in font.keys() if tag not in
                ("GlyphOrder", "head", "hhea", "maxp", "hmtx", "loca", "glyf",
                 "post", "cmap", "name")]:
        del font[tag]
    font.setGlyphOrder([".notdef", *names.values()])
    font["glyf"].glyphs = drawn
    font["glyf"].glyphOrder = font.getGlyphOrder()
    font["hmtx"].metrics = widths
    for table in font["cmap"].tables:
        table.cmap = {ord(char): f"g{i + 1}" for i, char in enumerate(LETTERS)}
    font["post"].formatType = 3.0
    font["name"].names = [
        record for record in font["name"].names if record.nameID in (0, 13, 14)
    ]
    font["name"].setName(f"InterLabel-{weight}", 6, 3, 1, 0x409)
    part = KernTable_format_0()
    part.coverage, part.tupleIndex, part.apple = 1, None, False
    part.version = 0
    part.kernTable = {
        (names[left], names[right]): step for (left, right), step in steps.items()
    }
    font["kern"] = newTable("kern")
    font["kern"].version, font["kern"].kernTables = 0, [part]
    path = OUT / f"label-{weight}.ttf"
    font.save(path, reorderTables=True)
    print(path.name, path.stat().st_size, "bytes,", len(steps), "kerning steps")


OUT.mkdir(exist_ok=True)
for weight in (500, 600, 700, 800, 850):
    make(weight)
copy(INTER / "LICENSE", OUT / "LICENSE")
