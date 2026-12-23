#!/usr/bin/env python3
"""pack.py DIR OUT: KILO's pictures (mood-NN.png) into one file, kilo.pak. Header KPK1, count, then mood[12] index offset length."""
import glob, os, re, struct, sys
items = sorted(glob.glob(os.path.join(sys.argv[1], '*.png'))); data = []; off = 8 + 24 * len(items); head = b''
for p in items:
    m = re.fullmatch(r'([a-z]+)-(\d+)\.png', os.path.basename(p)); b = open(p, 'rb').read(); head += struct.pack('<12sIII', m[1].encode(), int(m[2]), off, len(b)); off += len(b); data.append(b)
open(sys.argv[2], 'wb').write(b'KPK1' + struct.pack('<I', len(items)) + head + b''.join(data)); print(len(items), 'pictures', off, 'bytes')
