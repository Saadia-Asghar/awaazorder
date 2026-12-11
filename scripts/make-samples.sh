#!/usr/bin/env bash
# Generates SYNTHETIC robot-voice order notes (espeak-ng) as WhatsApp-style .ogg/opus files for testing Transcribe.
# Real human voice notes are better for the demo; these are only a fallback. Needs espeak-ng and ffmpeg.
set -euo pipefail
OUT="$(cd "$(dirname "$0")/.." && pwd)/samples"
mkdir -p "$OUT"
make() { # voice, speed, name, text
  espeak-ng -v "$1" -s "$2" -w "$OUT/$3.wav" "$4"
  ffmpeg -y -loglevel error -i "$OUT/$3.wav" -ac 1 -ar 16000 -c:a libopus -b:a 24k "$OUT/$3.ogg"
  rm "$OUT/$3.wav"
  echo "$OUT/$3.ogg"
}
make ur 140 order1-urdu "حاجی صاحب، دو پیٹی ٹپال دانے دار، ایک کارٹن سرف بڑا، تین درجن لائف بوائے، اور ڈالڈا پانچ کلو بھیج دیں"
make hi 140 order2-hindi "भाई, दो कार्टन ओल्पर्स, पाँच पैकेट शान बिरयानी मसाला और दस किलो चीनी कल सुबह भेज देना"
make ur 140 order3-urdu "تانگ دو ڈبے، روح افزا چھ بوتل، اور کنور نوڈلز ایک پیٹی"
