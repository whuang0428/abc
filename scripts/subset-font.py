#!/usr/bin/env python3
"""Build the locally hosted English/IPA font from the pinned upstream source.

One-time tooling, outside the app's runtime/build dependencies:
  python3 -m venv /private/tmp/word-garden-font
  /private/tmp/word-garden-font/bin/pip install fonttools==4.69.1 brotli==1.2.1
  /private/tmp/word-garden-font/bin/python scripts/subset-font.py

The upstream font and its original OFL remain in the repository. This script
preserves copyright/license name records and fixes only the unused width axis.
"""

from hashlib import sha256
from pathlib import Path
import json

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "resources/fonts/NotoSans-Variable.ttf"
OUTPUT = ROOT / "public/fonts/NotoSans-LatinIPA.woff2"
SOURCE_SHA256 = "bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d"


def build() -> None:
    source_data = SOURCE.read_bytes()
    if sha256(source_data).hexdigest() != SOURCE_SHA256:
        raise ValueError("The source font differs from the pinned upstream file")

    font = TTFont(SOURCE, recalcTimestamp=False)
    original_codepoints = set(font.getBestCmap())
    # Printable ASCII/Latin-1, IPA and modifiers, combining marks, punctuation.
    wanted = set(range(0x20, 0x100)) | set(range(0x250, 0x370)) | set(range(0x2000, 0x2070))
    # Retain any extra font-supported characters introduced by course changes.
    wanted.update(map(ord, (ROOT / "src/content.ts").read_text(encoding="utf-8")))
    wanted &= original_codepoints

    options = subset.Options()
    options.name_IDs = ["*"]
    options.name_languages = ["*"]
    options.name_legacy = True
    options.layout_features = ["*"]
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=wanted)
    subsetter.subset(font)
    instantiateVariableFont(font, {"wdth": 100}, inplace=True)
    font.flavor = "woff2"
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    font.save(OUTPUT)
    font.close()

    with TTFont(OUTPUT) as result:
        missing = wanted - set(result.getBestCmap())
        axes = {axis.axisTag: [axis.minValue, axis.defaultValue, axis.maxValue] for axis in result["fvar"].axes}
        if missing or axes != {"wght": [100.0, 400.0, 900.0]}:
            raise ValueError(f"Font validation failed: missing={sorted(missing)}, axes={axes}")
        if not result["name"].getDebugName(0) or not result["name"].getDebugName(13):
            raise ValueError("The subset must retain copyright and license metadata")

    data = OUTPUT.read_bytes()
    OUTPUT.with_suffix(".coverage.json").write_text(json.dumps({
        "sha256": sha256(data).hexdigest(), "codepoints": sorted(wanted),
    }, separators=(",", ":")) + "\n", encoding="utf-8")
    print(json.dumps({"source_bytes": len(source_data), "output_bytes": len(data),
                      "reduction_percent": round((1 - len(data) / len(source_data)) * 100, 2),
                      "codepoints": len(wanted), "axes": axes, "sha256": sha256(data).hexdigest()}, indent=2))


if __name__ == "__main__":
    build()
