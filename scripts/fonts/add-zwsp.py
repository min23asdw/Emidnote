"""Add an empty, zero-advance glyph for U+200B ZERO WIDTH SPACE so break hints don't print as .notdef boxes.

Usage: pip install fonttools; python scripts/fonts/add-zwsp.py src/assets/fonts/Sarabun-*.ttf
Sarabun (OFL 1.1, no Reserved Font Name) comes from github.com/google/fonts/tree/main/ofl/sarabun."""
import sys
from fontTools.ttLib import TTFont
from fontTools.pens.ttGlyphPen import TTGlyphPen
for path in sys.argv[1:]:
    f = TTFont(path)
    if 'DSIG' in f: del f['DSIG']  # the signature no longer matches once the font changes
    name = 'uni200B'
    if name not in f.getGlyphOrder():
        f.setGlyphOrder(f.getGlyphOrder() + [name])
        f['glyf'][name] = TTGlyphPen(None).glyph()
        f['hmtx'][name] = (0, 0)
    for t in f['cmap'].tables:
        if t.isUnicode(): t.cmap[0x200B] = name
    f.save(path)
    print(path, TTFont(path).getBestCmap()[0x200B])
