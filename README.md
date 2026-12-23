<img src="icons/icon128.png" width="96" alt="Mega Stream logo">

# Mega Stream: Kick, Twitch and YouTube extension

A free browser extension that forces the best video quality, shows stream latency, speeds up video, reloads a stuck player and sharpens the picture on **Kick**, **Twitch** and **YouTube**. Works especially well with Kick.

For Brave, Chrome, Edge, Opera and other Chromium browsers. No account, no ads, no tracking.

**[Download the latest version](https://github.com/BrikBeans/mega-stream/releases/latest)**

![Mega Stream](store/screenshot-1.png)

## What it does

### Works especially well with Kick
- **Best quality from the start.** In tests without a Kick account, Auto stayed at 720p on streams that had 1080p60. With an account you may already get more. Either way, Mega Stream picks the best quality for you.
- **You stay in charge.** Pick a quality yourself in Kick's menu and it is left alone until the next stream.
- **Handles bad internet.** Three stalls in a minute and it drops one quality step, then tries the better one again later.
- **Live delay next to the chat title.** A small badge next to the chat title with the seconds you are behind the streamer, taken from Kick's own player.
- **Click the badge to reload the player.** The stream starts again at live, and the page and chat stay as they are. On YouTube it jumps to live instead.
- **Stay close to live (low latency catch-up).** When a Kick stream falls behind, Mega Stream plays it up to 1.2x faster and glides back to normal near live. The speed keeps adjusting to how far behind you are, how much video is loaded and how steady your connection is. If you get stuck far behind, it skips ahead or restarts the player at live. It leaves you alone if you rewind on purpose.

### Twitch and YouTube
- **Best quality.** Twitch goes to Source (1080p60). YouTube goes up to 1440p on a normal screen, and up to 4K in big-screen mode (you choose the limit).
- **Live delay.** Shown next to the Twitch chat title, or on the video on YouTube Live. Twitch already speeds up a little by itself, so there Mega Stream only skips ahead when you are more than 10 seconds behind. YouTube Live gets a gentle 1.06x catch-up in big-screen mode.

### Speed keys on sites with a normal web video player
- **Speed box on the video.** The current speed sits in the top left corner. Hover for **« − + »**, drag it anywhere, double click for normal speed. It looks and works like the one in Video Speed Controller.
- **S** is slower and **D** is faster, from 0.25x to 4x. They never fire while you type.
- Nine more keys are off until you turn them on: normal speed, 1.8x, back and forward 10 seconds, show or hide the speed box, fill the window, fullscreen, dim the page and picture filter. Any key can be changed.
- Your speed is remembered, and put back when a site resets it.

### Sharper picture
- **Stream Enhancer** adds light sharpening and a little color on Kick, Twitch and YouTube.
- It switches itself off when the browser isn't using your graphics card, or when too many frames are dropped. If frames keep dropping, quality goes down one step.

### Big-screen mode (projector or TV)
- Turns on by itself when the browser window is on a screen placed above your main one, or set it to Always on.
- Adds picture presets (including one for gray projector screens), sliders, a page dimmer, fill-the-window and a mouse that hides in fullscreen.

## Good to know
- It can't raise the quality of Netflix, Disney+ or Prime Video. Those sites set their own limits.
- On YouTube it turns down AV1 video, because many graphics cards can't play it smoothly. YouTube sends VP9 or H.264 instead. Setting Mega Stream to Off stops this too, from the next time a YouTube page loads.
- Kick, Twitch and YouTube change their players often, so a feature can break until it is updated.
- It doesn't run on Google Meet or Microsoft Teams.

## What people use it for
**How do I force 1080p60 / Source quality on Kick or Twitch?** Install Mega Stream. "Always best quality" is on from the start and picks 1080p60 / Source when the stream has it.

**How do I reduce Kick or Twitch stream latency / delay?** Turn on "Stay close to live" (on by default). On Kick it speeds playback up by up to 1.2x and eases back to normal near live. On Twitch it skips ahead when you are far behind. You can also click the live delay badge to reload the player without refreshing chat.

**How do I see stream delay (latency) on Kick, Twitch or YouTube Live?** The live latency counter shows next to the chat title on Kick and Twitch, or in the corner of YouTube Live video.

**How do I fix a stuck, buffering, frozen or delayed stream without refreshing the page?** Click the delay badge next to chat. Only the video player reloads. The page and chat stay open.

**How do I speed up video past 2x, or control HTML5 video speed with the keyboard?** Press **D** for faster and **S** for slower, from 0.25x up to 4x, on YouTube, Twitch, Kick, and any standard web video player (like Video Speed Controller).

**How do I make Kick, Twitch and YouTube streams look sharper?** Stream Enhancer sharpens video and boosts clarity on Kick, Twitch, and YouTube whenever your browser uses graphics acceleration.

**Why does YouTube lag, stutter or drop frames on AMD / older GPUs?** One common cause is AV1 video decoding on CPU. Mega Stream blocks AV1 on YouTube so you get smooth hardware-decoded VP9 or H.264 instead.

**How do I watch streams on a projector, ALR screen or TV?** Big-screen mode activates automatically on an overhead projector screen (or via Always on) with Gray ALR / Cinema Warm / Vivid picture presets, shadow lift, ambient dimmer, windowed fullscreen, and fullscreen cursor auto-hide.

## Fair questions
**Is this a copy of other extensions?** The ideas came from three extensions, credited below. The speed box and the speed buttons in the popup deliberately match the ones in Video Speed Controller, whose MIT licence allows that. The rest of the code is separate. See [CREDITS.md](CREDITS.md).

**Didn't Enhancer already show the delay by the chat?** Yes, and that is where the idea came from. Version 1.6.0 looked too much like it, so 1.6.1 has its own design: a badge next to the chat title, which stays visible.

**Does Off really mean off?** Yes, since 1.6.1. Before that, the AV1 setting on YouTube stayed on.

**Is Kick really stuck at 720p without this?** Only in tests without an account. It may differ for you.

## Install
1. Download the `mega-stream` zip from the [latest release](https://github.com/BrikBeans/mega-stream/releases/latest) and unzip it somewhere it can stay.
2. Open `brave://extensions` or `chrome://extensions`.
3. Turn on **Developer mode**, click **Load unpacked** and pick the unzipped folder.
4. Refresh any stream that was already open.

## How it works
| File | Job |
|---|---|
| `page_hook.js` | Runs in the page. Talks to each site's own player: quality, live delay, speed, catch-up |
| `content.js`, `content.css` | Keys, picture filters, the delay readout, big-screen mode |
| `background.js` | Checks which screen the window is on, and whether the graphics card is in use |
| `popup.*` | The settings window |

Kick plays video with the Amazon IVS player inside a web worker [5]. Mega Stream reads the quality list and live delay from that worker's messages, and sends quality changes the same way. The picture filters are standard SVG and CSS filters [8][9], and dropped frames come from the browser's own counter [7].

If your big screen isn't above your other screens, add a `monitor3.json` with its position, for example `{"x":1920,"y":0,"w":1920,"h":1080,"dpr":1}`.

## Credits and sources
Mega Stream was inspired by three other extensions. See [CREDITS.md](CREDITS.md) for what each one inspired and how the code was compared.

1. Ilya Grigorik, *Video Speed Controller* (MIT License). https://github.com/igrigorik/videospeed
2. Andrews54757, *FastStream*. https://github.com/Andrews54757/FastStream
3. *Enhancer* (enhancer.at). https://chromewebstore.google.com/detail/knaodoefkjbgmmilogebghadhmnphjih
4. Chrome for Developers, *Content scripts*. https://developer.chrome.com/docs/extensions/develop/concepts/content-scripts
5. Amazon Web Services, *IVS Player SDK: Web Guide*. https://docs.aws.amazon.com/ivs/latest/LowLatencyUserGuide/player-web.html
6. MDN, *HTMLMediaElement: playbackRate property*. https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/playbackRate
7. MDN, *HTMLVideoElement: getVideoPlaybackQuality() method*. https://developer.mozilla.org/en-US/docs/Web/API/HTMLVideoElement/getVideoPlaybackQuality
8. MDN, *feConvolveMatrix*. https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Element/feConvolveMatrix
9. MDN, *feComponentTransfer*. https://developer.mozilla.org/en-US/docs/Web/SVG/Reference/Element/feComponentTransfer

Links checked December 22, 2026.

## Licence
Free to use, change and share under the [MIT License](LICENSE).

## Privacy
Nothing is collected or sent anywhere. See [PRIVACY.md](PRIVACY.md).

Made by BrikBeans. Not made, approved or sponsored by Kick, Twitch, YouTube, Amazon or the extensions above. Their names belong to their owners.
