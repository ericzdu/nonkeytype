"""Generate src/wordlists/common.json: the most common English words, from the wordfreq dataset.

Run: pnpm wordlist   (uses uv to fetch wordfreq; nothing is installed into the project)

wordfreq data is CC BY-SA 4.0 (Robyn Speer et al.), see NOTICE.md.
"""

import json
import re
import sys
from pathlib import Path

from wordfreq import top_n_list, zipf_frequency

COUNT = int(sys.argv[1]) if len(sys.argv) > 1 else 2000
OUT = Path(__file__).resolve().parent.parent / "src" / "wordlists" / "common.json"

words = []
for w in top_n_list("en", COUNT * 3):
    # plain lowercase letters only: drops numbers, contractions and punctuation
    if re.fullmatch(r"[a-z]+", w) and (len(w) > 1 or w in ("a", "i")):
        words.append([w, round(zipf_frequency(w, "en"), 2)])
    if len(words) == COUNT:
        break

OUT.write_text(json.dumps(words, separators=(",", ":")) + "\n")
print(f"wrote {len(words)} words to {OUT}")
