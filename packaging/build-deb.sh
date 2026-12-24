#!/bin/bash
# NEXUS-GRID WORKSPACE — build the Debian package (amd64, Debian 12 and 13).
#   NEXUS_DENYLIST=/path/to/private/denylist packaging/build-deb.sh
# The release gate refuses to build when tools/check-clean.py finds customer data, or a catalogue link is broken.
# Output: packaging/out/nexus-grid-workspace_<version>_amd64.deb
# Property of NEXUS-GRIDS · Author: Ritesh Vyas
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(cat "$ROOT/VERSION")
OUT="$ROOT/packaging/out"
STAGE=$(mktemp -d)
trap 'rm -rf "$STAGE"' EXIT
export PATH=/opt/node/bin:$PATH

echo "== release gate"
if [ -n "${NEXUS_DENYLIST:-}" ]; then
    python3 "$ROOT/tools/check-clean.py" "$ROOT" >/tmp/nexus-clean.txt || { tail -30 /tmp/nexus-clean.txt; echo "REFUSED: customer data in the tree"; exit 1; }
    tail -1 /tmp/nexus-clean.txt
else
    echo "NEXUS_DENYLIST not set: clean check skipped (development build only)"; DEV=1
fi
python3 "$ROOT/catalog/catalog.py"
[ "${SKIP_LINKS:-}" = 1 ] || python3 "$ROOT/tools/check-links.py" | tail -1

echo "== web app"
# always from an empty output folder: vite keeps old hashed files otherwise (emptyOutDir is off for live servers)
find "$ROOT/frontend/dist" "$ROOT/frontend/dist-gw" -mindepth 1 -delete 2>/dev/null || true
( cd "$ROOT/frontend" && { [ -d node_modules ] || npm ci --include=dev --no-audit --no-fund; } && npm run build >/tmp/nexus-vite.txt 2>&1 ) || { tail -40 /tmp/nexus-vite.txt; exit 1; }
tail -2 /tmp/nexus-vite.txt

echo "== Python wheels (offline install, Python 3.11 + 3.13)"
BV="$ROOT/packaging/.buildvenv"
[ -x "$BV/bin/pip" ] || python3 -m venv "$BV"
PIP="$BV/bin/python -m pip"
W="$ROOT/packaging/wheels"
mkdir -p "$W"
for py in 3.11 3.13; do
    $PIP download --quiet --dest "$W" --only-binary=:all: --python-version "$py" --implementation cp \
        --platform manylinux_2_28_x86_64 --platform manylinux_2_17_x86_64 --platform manylinux2014_x86_64 --platform any \
        -r "$ROOT/backend/requirements.txt"
done
$PIP download --quiet --dest "$W" --only-binary=:all: pip setuptools wheel
ls "$W" | wc -l | xargs echo "wheels:"

echo "== release gate on the built web app (what actually ships)"
if [ -z "${DEV:-}" ]; then
    CHK=$(mktemp -d); cp -a "$ROOT/frontend/dist" "$CHK/bundle"
    python3 "$ROOT/tools/check-clean.py" "$CHK" >/tmp/nexus-clean-bundle.txt || { tail -20 /tmp/nexus-clean-bundle.txt; rm -rf "$CHK"; echo "REFUSED: customer data in the built web app"; exit 1; }
    rm -rf "$CHK"; tail -1 /tmp/nexus-clean-bundle.txt
fi

echo "== assemble"
D="$STAGE/opt/nexus-grid"
mkdir -p "$D" "$STAGE/usr/bin" "$STAGE/lib/systemd/system" "$STAGE/usr/share/doc/nexus-grid-workspace" "$STAGE/DEBIAN"
copy() { (cd "$ROOT" && tar --exclude='__pycache__' --exclude='*.pyc' --exclude='node_modules' -cf - "$@") | tar -xf - -C "$D"; }
copy backend common catalog installer engine phone
copy packaging/nginx tools/repo
mkdir -p "$D/frontend" && cp -a "$ROOT/frontend/dist" "$D/frontend/dist"
cp -a "$W" "$D/wheels"
cp "$ROOT/VERSION" "$D/VERSION"
install -m 0755 "$ROOT"/packaging/bin/* "$STAGE/usr/bin/"
install -m 0644 "$ROOT"/packaging/systemd/*.service "$STAGE/lib/systemd/system/"
cp "$ROOT/README.md" "$ROOT/LICENSE" "$ROOT/NOTICE.md" "$STAGE/usr/share/doc/nexus-grid-workspace/" 2>/dev/null || true
cp -a "$ROOT/docs/." "$STAGE/usr/share/doc/nexus-grid-workspace/" 2>/dev/null || true
sed "s/@VERSION@/$VERSION/" "$ROOT/packaging/debian/control.in" > "$STAGE/DEBIAN/control"
echo "Installed-Size: $(du -sk "$STAGE" | cut -f1)" >> "$STAGE/DEBIAN/control"
install -m 0755 "$ROOT"/packaging/debian/{postinst,prerm,postrm} "$STAGE/DEBIAN/"
find "$STAGE/opt" -type d -exec chmod 755 {} +
find "$STAGE/opt" -type f -exec chmod 644 {} +
chmod 755 "$D/installer/setup_server.py" "$D/installer/nexus_scan.py" "$D/installer/setup_text.py" "$D"/tools/repo/nexus-repo "$D"/tools/repo/nexus-repo-recv "$D"/tools/repo/nexus-store-sync "$D"/tools/repo/setup-update-server.sh

echo "== package"
mkdir -p "$OUT"
DEB="$OUT/nexus-grid-workspace_${VERSION}${DEV:+~dev}_amd64.deb"
dpkg-deb --root-owner-group -Zxz --build "$STAGE" "$DEB" >/dev/null
ls -la "$DEB"
sha256sum "$DEB" | tee "$DEB.sha256"
