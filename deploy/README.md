# Menu videos

Serve the repository over HTTP and open `/deploy/index.html`, or publish the
contents of `deploy/` as the web root. The page imports the bundled `./ophtml.js`.
After changing the canonical runtime, refresh this copy with
`cp dyHTML/ophtml.js deploy/ophtml.js`; the test suite checks they match.

The menu works with `script-src 'self' 'unsafe-inline'` and no `unsafe-eval`.
It uses script-free components and CSS custom properties for progress arcs;
no executable component attributes are needed, including in the Studio submenu.
The favicon uses the bundled `files/logo.svg`.

All page text uses the bundled `OP-Rounded-Pixel-Regular.woff2` font.

The page stays fixed to the viewport with body scrolling and overscroll disabled.
Phones and short windows use a grid that fits the available height: two columns
in portrait and three in landscape, with smaller menus centered automatically.
The menu has 20–32px of inner padding, with the circles grouped in the center
instead of spreading rows across the full screen height. Circles use
88% of their available cell size, capped at 128px, to leave space around them.
Circle sizes, headings, and captions adapt to the screen; Back keeps a minimum
44px target and remains above the bottom safe area. Very short landscape screens
hide the secondary tagline to leave room for navigation. Resizing, rotation, and
browser toolbar changes recalculate the layout and drag boundaries.

Menu items use a dark gray background (`#1c1c1c`) with two gently moving gray wave
layers on hover or keyboard focus. Wave edges fade gradually, and the layers
have independent fade cycles and randomized shapes, timing, and phases. Mouse
movement shifts them in opposite directions with a small, smoothly eased random
drift. Pointer updates are coalesced to one per animation frame; CSS handles the
motion between updates. Waves fade in and out over 650ms. White labels enlarge
by 12%. Wave animation pauses when an item is no longer hovered or focused, and
stays static when reduced motion is requested.

Hovering Studio, OP Server, or Store shows a paused frame from that recording's midpoint.
Vertical pointer movement smoothly scrubs forward when moving down and backward when
moving up, at up to 0.6× normal speed. Each 100 pixels moves the target by 1.2
seconds; the preview settles at that target and remains paused. Each new hover
resets to the midpoint. Leaving cancels scrubbing and hides the background.
Acceleration, direction changes, and stopping ease smoothly. The animation clock
continues while a frame decodes, and only the latest frame is requested once the
decoder is available, avoiding a queue of stale seeks.

Studio randomly chooses `studio1.mp4` or `studio2.mp4` on each new visit. The
chosen recording stays the same from hover into playback and while playback is
paused or resumed. Both supplied files are used as-is on desktop and mobile,
without re-encoding. OP Server uses the previous Studio recording, now named
`OSserver.mp4`, with its existing smaller variant named `OSserver-mobile.mp4`.

Clicking, tapping, or pressing Enter/Space selects an item and starts muted,
looping playback. Studio opens its games submenu; OP Server and Store keep the
main menu available while their recordings play. Back stops the selection and returns home.
Previewing another item temporarily pauses the selected recording; leaving that
preview resumes the selection. Only one video runs at a time. Hidden pages pause
playback and resume the selected video when visible. Each video uses grayscale
and 15% opacity, with a 600ms fade-in. Screen blending lets the page show through black pixels; a 1.2×
contrast filter suppresses near-black compression noise while retaining lighter
details. This is browser compositing; the MP4 files remain unchanged and do not
contain an alpha channel. Studio fills the viewport on desktop and mobile,
using a centered crop that preserves the video's proportions. OP Server and
Store display at the selected file's native pixel dimensions, centered in the
viewport, with overflow clipped at the edges.

Only the recording chosen for the current menu item is requested when it is
first shown. For OP Server and Store, screens up to 700 CSS pixels wide, primary
touch pointers, Save-Data connections, and reported 2G connections use the
smaller file, including phones in landscape. These sources stay attached for
quick subsequent previews. Studio uses its two original recordings on all devices.

| Asset | Dimensions | Frame rate | File size |
| --- | --- | --- | --- |
| `files/studio1.mp4` | 1280 × 720 | 24 fps | 5,172,269 bytes |
| `files/studio2.mp4` | 1280 × 720 | 24 fps | 5,490,400 bytes |
| `files/OSserver.mp4` | 1280 × 984 | 60 fps | 2,476,973 bytes |
| `files/OSserver-mobile.mp4` | 768 × 590 | 60 fps | 1,343,047 bytes |
| `files/store.mp4` | 1280 × 936 | 60 fps | 2,487,828 bytes |
| `files/store-mobile.mp4` | 768 × 562 | 60 fps | 1,069,508 bytes |

The four OP Server and Store variants contain H.264 video without audio, with a keyframe every 0.2 seconds
and the MP4 metadata before the media payload (`+faststart`). The short keyframe
interval, single reference frame, and absence of B-frames reduce the work needed
for forward/backward seeking. The 60 fps sources allow smoother slow movement.
Their source recordings are stored at `files/studio.mov` (now OP Server) and
`files/Store.mov`. The page requests MP4 files; all playback is muted, including
the audio tracks present in the two original Studio clips.

The static host should serve MP4s as `video/mp4` and support byte ranges with
`206 Partial Content`, `Content-Range`, and `Accept-Ranges: bytes`. This allows
progressive playback and seeking without waiting for a complete download. Use
normal HTTP cache validation (ETag or Last-Modified) so replacements can update.

To replace the assets, encode the new source with FFmpeg:

```sh
ffmpeg -i input.mov -map 0:v:0 -an -map_metadata -1 \
  -vf 'fps=60,scale=1280:-2:flags=lanczos' \
  -c:v libx264 -preset slow -tune fastdecode -crf 30 -maxrate 1200k -bufsize 1200k \
  -bf 0 -refs 1 -pix_fmt yuv420p -profile:v main -level 4.2 \
  -g 12 -keyint_min 12 -sc_threshold 0 -movflags +faststart deploy/files/OSserver.mp4

ffmpeg -i input.mov -map 0:v:0 -an -map_metadata -1 \
  -vf 'fps=60,scale=768:-2:flags=lanczos' \
  -c:v libx264 -preset slow -tune fastdecode -crf 31 -maxrate 650k -bufsize 650k \
  -bf 0 -refs 1 -pix_fmt yuv420p -profile:v main -level 3.1 \
  -g 12 -keyint_min 12 -sc_threshold 0 -movflags +faststart deploy/files/OSserver-mobile.mp4
```

For Store, use `deploy/files/Store.mov` as input with the same encoding settings,
and write the outputs to `deploy/files/store.mp4` and `deploy/files/store-mobile.mp4`.

Run the focused browser checks with an installed Playwright browser, or supply a
Chrome executable using `OPHTML_BROWSER_PATH`:

```sh
node --test --test-timeout=60000 tests/studio.browser.test.mjs
```

The tests cover paused midpoint previews, slow forward/backward scrubbing,
decoded frame cadence in both directions, wave fading and mouse response,
motion preferences, appearance, black-background blending, random Studio source
selection, handoffs between Studio, OP Server, and Store,
actual desktop/mobile playback, lazy loading, submenu behavior, keyboard activation, simulated page
visibility, interrupted startup, and playback before full download on a throttled
connection. Screenshots go to the system temporary directory.
