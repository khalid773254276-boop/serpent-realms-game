#!/usr/bin/env bash
# Generate every SERPENT REALMS icon from the single approved master artwork.
#
#   assets/icon-source/serpent-realms-icon-master.png   (1254x1254, sRGB, the approved art)
#
# Rules this script obeys:
#   * the master is NEVER cropped, stretched, distorted or redrawn
#   * every output is a proportional downscale of the whole master
#   * where a platform applies a shaped mask, the artwork is scaled DOWN and centred on a
#     background of the artwork's own surround colour (pure black) instead of being cropped
#   * the scale for each family is chosen so the complete gold frame + logo survive the
#     mask that platform actually applies (verified by scripts/verify-icons.mjs)
#
# Usage:  npm run icons
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MASTER="$ROOT/assets/icon-source/serpent-realms-icon-master.png"
OUT="$ROOT/public"

# the artwork sits on a pure black surround; padding with the same colour is seamless
BG="#000000"
FILTER="Lanczos"

[ -f "$MASTER" ] || { echo "missing master artwork: $MASTER" >&2; exit 1; }

# ---------------------------------------------------------------------------
# scale constants (fraction of the output canvas occupied by the artwork)
#
# These are not guesses. `scripts/verify-icons.mjs` re-renders each icon under the
# mask its platform applies and fails if a single artwork pixel falls outside the
# safe circle. The values below are the largest that pass.
# ---------------------------------------------------------------------------
FULL=1.00        # no mask is applied (favicon, PWA "any")
APPLE=0.74       # iOS rounded-rect mask
ANDROID_LEGACY=0.72   # square/rounded-square launcher icon
ANDROID_ROUND=0.60    # explicitly circular legacy icon (square art must fit a circle:
                       # badge half-diagonal <= icon radius, verified by scripts/verify-icons.mjs)
ANDROID_ADAPTIVE=0.48 # 108dp adaptive foreground, inside the 66.7% and 61.1% circles
PWA_MASKABLE=0.64     # 80% maskable safe circle

# render <scale> <px> <dest> [extra convert args...]
# Flattened onto the artwork's own surround colour. Used for every icon a platform shows as a
# finished square bitmap (favicon, apple, pwa, legacy launcher).
render() {
  local scale="$1" size="$2" dest="$3"; shift 3
  local inner
  inner=$(awk -v s="$scale" -v n="$size" 'BEGIN { printf "%d", (n * s) + 0.5 }')
  mkdir -p "$(dirname "$dest")"
  convert "$MASTER" -filter "$FILTER" -resize "${inner}x${inner}" \
    -background "$BG" -gravity center -extent "${size}x${size}" \
    -alpha remove -alpha off "$@" "$dest"
}

# render_alpha <scale> <px> <dest>
# Padded with TRANSPARENCY instead of black. Required for the Android adaptive icon
# FOREGROUND layer, which composites over a separate background layer.
# The approved art sits on a pure black surround, so black is lifted to transparent with a
# tight threshold: the badge itself stays fully opaque and keeps its own colours.
render_alpha() {
  local scale="$1" size="$2" dest="$3"
  local inner
  inner=$(awk -v s="$scale" -v n="$size" 'BEGIN { printf "%d", (n * s) + 0.5 }')
  mkdir -p "$(dirname "$dest")"
  convert "$MASTER" -filter "$FILTER" -resize "${inner}x${inner}" \
    -background "$BG" -gravity center -extent "${size}x${size}" \
    \( +clone -colorspace Gray -threshold 2% -blur 0x0.6 \) \
    -alpha off -compose CopyOpacity -composite "$dest"
}

# ---------------------------------------------------------------- browser favicons
# Displayed as a plain square; no platform mask, so the artwork is used full-bleed.
render $FULL 16  "$OUT/favicon-16x16.png"
render $FULL 32  "$OUT/favicon-32x32.png"
render $FULL 48  "$OUT/favicon-48x48.png"
# multi-resolution .ico for legacy request and Windows pinning
convert "$OUT/favicon-16x16.png" "$OUT/favicon-32x32.png" "$OUT/favicon-48x48.png" "$OUT/favicon.ico"
echo "  favicon.ico            16/32/48"

# ---------------------------------------------------------------- apple touch icon
# iOS masks corners and ignores transparency, so the artwork is inset and flattened onto black.
render $APPLE 180 "$OUT/apple-touch-icon.png"
echo "  apple-touch-icon.png   180"

# ---------------------------------------------------------------- PWA
# "any" icons are shown as supplied, so full-bleed.
render $FULL 192 "$OUT/icon-192.png"
render $FULL 512 "$OUT/icon-512.png"
# maskable icons can be clipped to an 80% circle by the launcher: inset, never cropped.
render $PWA_MASKABLE 192 "$OUT/icon-maskable-192.png"
render $PWA_MASKABLE 512 "$OUT/icon-maskable-512.png"
echo "  icon-192/512, icon-maskable-192/512"

# ---------------------------------------------------------------- Android launcher
# Density buckets: mdpi 1x, hdpi 1.5x, xhdpi 2x, xxhdpi 3x, xxxhdpi 4x
declare -A DENSITY=( [mdpi]=1 [hdpi]=1.5 [xhdpi]=2 [xxhdpi]=3 [xxxhdpi]=4 )
for d in mdpi hdpi xhdpi xxhdpi xxxhdpi; do
  m=${DENSITY[$d]}
  legacy=$(awk -v m="$m" 'BEGIN { printf "%d", 48 * m }')       # 48dp launcher icon
  adapt=$(awk -v m="$m" 'BEGIN { printf "%d", 108 * m }')       # 108dp adaptive canvas
  dir="$OUT/android/mipmap-$d"

  render $ANDROID_LEGACY "$legacy" "$dir/ic_launcher.png"
  render $ANDROID_ROUND  "$legacy" "$dir/ic_launcher_round.png"
  # Adaptive icon: a transparent foreground (the complete badge, inset into the safe zone) over a
  # solid background that matches the artwork's own surround, so any launcher mask looks seamless.
  render_alpha $ANDROID_ADAPTIVE "$adapt" "$dir/ic_launcher_foreground.png"
  convert -size "${adapt}x${adapt}" xc:"$BG" -alpha off "$dir/ic_launcher_background.png"
  # monochrome layer (Android 13+ themed icons): the badge silhouette, used by some launchers
  convert "$dir/ic_launcher_foreground.png" -alpha extract "$dir/ic_launcher_monochrome.png"
  echo "  android/mipmap-$d  legacy=${legacy}px adaptive=${adapt}px"
done

echo
echo "done -> $OUT"
