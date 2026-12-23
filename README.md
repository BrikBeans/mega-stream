<img src="icons/icon128.png" width="96" alt="Mega Stream logo">

# Mega Stream

Best quality, live delay, speed keys and a sharper picture for **Kick**, **Twitch** and **YouTube**. Works especially well with Kick.

For Brave, Chrome and other Chromium browsers. No account, no ads, no tracking.

![Mega Stream](store/screenshot-1.png)

## What it does

### Works especially well with Kick
- **Best quality from the start.** In tests without a Kick account, Auto stayed at 720p on streams that had 1080p60. With an account you may already get more. Either way, Mega Stream picks the best quality for you.
- **You stay in charge.** Pick a quality yourself in Kick's menu and it is left alone until the next stream.
- **Handles bad internet.** Three stalls in a minute and it drops one quality step, then tries the better one again later.
- **Live delay next to the chat title.** A small badge next to the chat title with the seconds you are behind the streamer, taken from Kick's own player.
- **Smooth motion.** Kick is never sped up to catch up, because that makes 60 fps look uneven. If you fall more than 12 seconds behind, it makes one jump forward instead, unless you rewound on purpose.

### Twitch and YouTube
- **Best quality.** Twitch goes to Source. YouTube goes up to 1440p on a normal screen, and up to 4K in big-screen mode (you choose the limit).
- **Live delay.** Next to the Twitch chat title, or in the corner of a YouTube live video.
- **Gentle catch-up in big-screen mode.** 1.06x when you are more than 8 seconds behind, back to normal at 4.

### Speed keys on sites with a normal web video player
- **S** is slower and **D** is faster, from 0.25x to 4x. They never fire while you type.
- Nine more keys are off until you turn them on: normal speed, 1.8x, back and forward 10 seconds, a speed badge, fill the window, fullscreen, dim the page and picture filter. Any key can be changed.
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

## Fair questions
**Is this a copy of other extensions?** The ideas came from three extensions, credited below. The code is separate. See [CREDITS.md](CREDITS.md) for how that was checked and what the check can't show.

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
