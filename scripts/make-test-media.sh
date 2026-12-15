#!/bin/sh
# Short audio and video files for trying ClickPlay and for the end-to-end test (needs ffmpeg).
set -e
cd "$(dirname "$0")/.."
out=test/media
rm -rf "$out"
mkdir -p "$out/show" "$out/extra" "$out/tone"

tone() { # seconds freq file
  ffmpeg -loglevel error -y -f lavfi -i "sine=frequency=$2:duration=$1" -af "afade=t=in:d=0.2,afade=t=out:st=$(awk "BEGIN{print $1-0.3}"):d=0.3" "$3"
}

tone 4 440 "$out/show/01 Opening song.mp3"
tone 3 554 "$out/show/02 Walk-in music with a longer title.m4a"
ffmpeg -loglevel error -y -f lavfi -i "testsrc2=size=1280x720:rate=30:duration=3" \
  -f lavfi -i "sine=frequency=660:duration=3" -c:v libx264 -pix_fmt yuv420p -c:a aac -shortest \
  "$out/show/03 Intro video.mp4"
tone 3 330 "$out/show/04 שיר בעברית.flac"
tone 2 880 "$out/show/05 Closing.wav"

# Pictures with a track's name, which the player shows: a JPG, a PNG poster for the video, and a
# tall picture with an upper-case extension and a Hebrew name.
picture() { # source file
  ffmpeg -loglevel error -y -f lavfi -i "$1" -frames:v 1 "$2"
}
picture "gradients=s=1280x720:c0=0x5f43d8:c1=0xff8a65:c2=0xffd9df:n=3:seed=7" "$out/show/01 Opening song.jpg"
picture "mandelbrot=s=1280x720" "$out/show/03 Intro video.png"
picture "gradients=s=720x1280:c0=0x1b4332:c1=0x95d5b2:n=2:seed=3" "$out/show/04 שיר בעברית.PNG"

tone 2 500 "$out/extra/Encore.ogg"
printf 'this is not audio' > "$out/extra/Broken file.mp3"

# A steady A (440 Hz) long enough to measure the key change: 5 steps up is 587 Hz, 5 down 330 Hz.
tone 14 440 "$out/tone/A440.wav"

echo "Test media in $out"
