"""Turn the eight letters of BEAMFORM into outlines for the 3D scene (Archivo, slightly narrow, extra bold).

    pip install fonttools brotli && python scripts/make_letters.py
"""
import json
from pathlib import Path

from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

web = Path(__file__).resolve().parents[1]
font = TTFont(web / "node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2")
axes = {a.axisTag for a in font["fvar"].axes}
font = instantiateVariableFont(font, {k: v for k, v in {"wdth": 80, "wght": 800}.items() if k in axes})
glyphs, cmap, upm = font.getGlyphSet(), font.getBestCmap(), font["head"].unitsPerEm
out = {}
for ch in sorted(set("BEAMFORM")):
    pen = DecomposingRecordingPen(glyphs)
    glyphs[cmap[ord(ch)]].draw(pen)
    out[ch] = {"w": glyphs[cmap[ord(ch)]].width / upm,
               "d": [[op[0], *(round(v / upm, 4) for p in args if p for v in p)] for op, args in pen.value]}
(web / "src/data/letters.json").write_text(json.dumps(out, separators=(",", ":")) + "\n")
print({k: v["w"] for k, v in out.items()}, axes)
