#!/usr/bin/env python3
"""NEXUS-GRID WORKSPACE — release gate: fail if any customer-specific data is left in the source tree.

The deny-list itself is private (it names the customer it protects), so it is NOT part of this repository.
Point NEXUS_DENYLIST at a folder holding:
  patterns.txt  one regular expression per line (case-sensitive unless it starts with (?i))
  people.txt    one literal per line: user names, full names, mail domains (matched case-insensitively, whole words)
Usage:  NEXUS_DENYLIST=/path/to/denylist tools/check-clean.py [tree]      exit 0 = clean, 1 = findings

Property of NEXUS-GRIDS · Author: Ritesh Vyas
"""
import os
import re
import sys

ALLOW = {"ritesh vyas"}                                   # the author credit is intentional
SKIP_DIRS = {".git", "node_modules", "dist", "dist-gw", "build", ".gradle", "__pycache__", "venv", ".buildvenv", "wheels", "out"}
TEXT_EXT = None                                           # every file that decodes as text is checked


def load(folder):
    pats, people = [], []
    with open(os.path.join(folder, "patterns.txt"), encoding="utf-8") as f:
        pats = [re.compile(p.strip()) for p in f if p.strip() and not p.startswith("#")]
    with open(os.path.join(folder, "people.txt"), encoding="utf-8") as f:
        words = sorted({w.strip() for w in f if w.strip() and w.strip().lower() not in ALLOW}, key=len, reverse=True)
    if words:                                             # one pattern for all of them: fast on big trees
        people.append(re.compile(r"(?<![\w.-])(?:" + "|".join(map(re.escape, words)) + r")(?![\w-])", re.I))
    return pats, people


def main():
    folder = os.environ.get("NEXUS_DENYLIST")
    if not folder:
        sys.exit("Set NEXUS_DENYLIST to the private deny-list folder.")
    root = sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    pats, people = load(folder)
    found = 0
    for d, dirs, files in os.walk(root):
        dirs[:] = [x for x in dirs if x not in SKIP_DIRS]
        for name in files:
            p = os.path.join(d, name)
            rel = os.path.relpath(p, root)
            hit_name = [r.pattern for r in pats + people if r.search(rel)]
            if hit_name:
                print(f"{rel}: file name matches {hit_name[0]}"); found += 1
            try:
                with open(p, encoding="utf-8") as f:
                    lines = f.read().splitlines()
            except (UnicodeDecodeError, OSError):
                continue                                  # binary (images, fonts): names checked above
            for i, line in enumerate(lines, 1):
                for r in pats + people:
                    m = r.search(line)
                    if m and m.group(0).lower() not in ALLOW:
                        print(f"{rel}:{i}: {m.group(0)!r}  |  {line.strip()[:140]}"); found += 1
                        break
    print(f"\n{found} finding(s)" if found else "clean: no customer-specific data found")
    sys.exit(1 if found else 0)


if __name__ == "__main__":
    main()
