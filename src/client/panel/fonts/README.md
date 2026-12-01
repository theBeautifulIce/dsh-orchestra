# Orchestra Saira subset

Source: https://github.com/hhikr/endfield-ui-skill/tree/96702a36317b4c76538d1a20ed6beaae4e6067e2/templates/flutter/fonts

Saira by The Saira Project Authors, SIL Open Font License 1.1. The complete license is in `Saira-OFL.txt` and is embedded in `saira.ts` so it remains in the distributed client. No game font or image assets are used.

The variable font keeps the wght 100–900 and wdth 50–125 axes. FontTools subsets U+0020–00FF, U+2000–206F, U+20AC, U+2122 and U+2212, retains name IDs/languages, and saves WOFF (zlib). The resulting 112,812-byte font is embedded as a data URL so the plugin makes no font network request. Chinese falls back to the existing system sans-serif stack.

WOFF SHA-256: `b4d97babecf7408a4ab01106de316ec402f729a1bac16bc160fff857d29b896a`

Reproduction: load the source TTF with `fontTools.ttLib.TTFont`; create `subset.Options()` with `flavor='woff'`, `name_IDs=['*']`, `name_legacy=True`, `name_languages=['*']`; populate the unicode ranges above with `subset.Subsetter`, subset the font, set `font.flavor='woff'`, and save. Base64-encode the result in the existing CSS declaration without changing the family name or ranges. FontTools is a maintainer tool, not an application dependency.
