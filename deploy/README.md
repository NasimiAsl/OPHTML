# Studio video

Serve the repository over HTTP and open `/deploy/Index.html`. The page imports
`../dyHTML/ophtml.js`, so keep that relative path available when deploying.

Hovering Studio shows a paused frame from the recording's midpoint. Vertical
pointer movement smoothly scrubs forward when moving down and backward when
moving up, at up to 0.6× normal speed. Each 100 pixels moves the target by 1.2
seconds; the preview settles at that target and remains paused. Each new hover
resets to the midpoint. Leaving cancels scrubbing and hides the background.

Clicking, tapping, or pressing Enter/Space on Studio starts muted, looping playback
while its submenu is open. Back stops it. Hidden pages pause playback; an open
Studio resumes when the page becomes visible. The video uses 30% opacity,
grayscale, and a 3px blur.

Neither MP4 is requested until Studio is first used. Screens up to 700 CSS pixels
wide, Save-Data connections, and reported 2G connections use the smaller file.
The selected source stays attached for quick subsequent previews.

| Asset | Dimensions | Frame rate | File size |
| --- | --- | --- | --- |
| `files/studio.mp4` | 1280 × 984 | 24 fps | 1,559,539 bytes |
| `files/studio-mobile.mp4` | 768 × 590 | 24 fps | 767,232 bytes |

Both files contain H.264 video without audio, with a keyframe every two seconds
and the MP4 metadata before the media payload (`+faststart`). The original
26,029,116-byte recording is kept outside this repository.

The static host should serve MP4s as `video/mp4` and support byte ranges with
`206 Partial Content`, `Content-Range`, and `Accept-Ranges: bytes`. This allows
progressive playback and seeking without waiting for a complete download. Use
normal HTTP cache validation (ETag or Last-Modified) so replacements can update.

To replace the assets, encode the new source with FFmpeg:

```sh
ffmpeg -i input.mov -map 0:v:0 -an -map_metadata -1 \
  -vf 'fps=24,scale=1280:-2:flags=lanczos' \
  -c:v libx264 -preset slow -crf 27 -maxrate 1500k -bufsize 3000k \
  -pix_fmt yuv420p -profile:v main -level 4.0 \
  -g 48 -keyint_min 48 -sc_threshold 0 -movflags +faststart deploy/files/studio.mp4

ffmpeg -i input.mov -map 0:v:0 -an -map_metadata -1 \
  -vf 'fps=24,scale=768:-2:flags=lanczos' \
  -c:v libx264 -preset slow -crf 28 -maxrate 650k -bufsize 1300k \
  -pix_fmt yuv420p -profile:v main -level 3.1 \
  -g 48 -keyint_min 48 -sc_threshold 0 -movflags +faststart deploy/files/studio-mobile.mp4
```

Run the focused browser checks with an installed Playwright browser, or supply a
Chrome executable using `OPHTML_BROWSER_PATH`:

```sh
node --test --test-timeout=60000 tests/studio.browser.test.mjs
```

The tests cover paused midpoint previews, slow forward/backward scrubbing,
appearance, actual desktop/mobile playback, lazy loading, submenu behavior,
keyboard activation, simulated page visibility, interrupted startup, and playback
before full download on a throttled connection. Screenshots go to the system
temporary directory.
