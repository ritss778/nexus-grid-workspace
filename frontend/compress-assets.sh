#!/bin/sh
# Run after every `vite build`: pre-compresses the hashed assets once (nginx serves the .gz via gzip_static) and prunes old builds.
cd /opt/nexus-grid/frontend/dist/assets || exit 1
find . -type f \( -name '*.js' -o -name '*.css' -o -name '*.svg' -o -name '*.json' \) ! -name '*.gz' -mmin -30 -exec gzip -9 -kf {} +
find . -type f -mmin +30 -delete        # builds older than 30 min are superseded (index.html is rewritten by every build)
ls | wc -l
