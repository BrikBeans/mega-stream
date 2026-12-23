# Credits

These extensions gave Mega Stream its ideas. Go try them.

| Extension | By | Licence | What it inspired |
|---|---|---|---|
| [Video Speed Controller](https://github.com/igrigorik/videospeed) | Ilya Grigorik | MIT, Copyright (c) 2014 Ilya Grigorik | Speed and skip keys, the on-screen speed badge, putting your speed back when a site resets it |
| [FastStream](https://github.com/Andrews54757/FastStream) | Andrews54757 | All rights reserved (its LICENSE.md asks for permission before using the code) | Loading video ahead, filling the window, picture filters |
| [Enhancer](https://chromewebstore.google.com/detail/knaodoefkjbgmmilogebghadhmnphjih) | enhancer.at | No licence found on its store page | Best quality on Twitch and Kick, catching up with live, showing the live delay in the chat header |

## Was code copied?
The speed box added in 1.7.0 and the popup's speed buttons in 1.8.1 follow Video Speed Controller's on purpose, including the style values. Its MIT licence allows that, and the notice is in [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md). The rest is Mega Stream's own code. On December 22, 2026 version 1.6.1 was compared with the published code of all three extensions (Video Speed Controller 0.12.0, FastStream from GitHub, and Enhancer from the Chrome Web Store), looking for matching runs of 14 code words. Only short, common snippets matched, such as `display: inline-flex; align-items: center`.

What that check can't show: it finds copied text, not code that was reworded, and Enhancer's published code is compressed, which makes matches harder to find.

## The live delay badge
Showing the delay by the chat was Enhancer's idea. Its published code was looked at to see where it puts it, and Mega Stream 1.6.0 used the same spot with a similar look. Since 1.6.1 the badge has its own design and place: next to the chat title instead of replacing it. The code for it was written separately. Clicking the delay to get back to live was Enhancer's idea too. Mega Stream does it by loading the stream again.
