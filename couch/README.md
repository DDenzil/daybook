# Couch
A lean, ad-free-looking TV launcher and media player (PWA). Cast or mirror it from a phone or tablet to a TV. No build step, no dependencies. Type, paste or speak into the top bar: YouTube links play in-app, direct media links play in the built-in player.

## Publish on GitHub Pages
Push these files to a repo (e.g. `couch`), then Settings > Pages > deploy from the `main` branch root. Open `https://USER.github.io/couch/`.

## Install on iPhone/iPad
Open the URL in Safari, tap Share, then "Add to Home Screen". In-app YouTube search needs a free YouTube Data API v3 key (Settings).

## Install on Android
Open the URL in Chrome, then menu > Install app (or Add to Home screen). Settings also shows an "Install app" button when Chrome offers it.

## Casting
iPhone/iPad: "Send to TV" uses AirPlay. Android (Chrome): it uses Chrome's cast picker, so a Chromecast / Android TV box on the same network appears. Use the YouTube app to cast YouTube.

## TV screen + phone remote
On the TV's browser open the app, tap the quiet "TV screen" link (or Settings > "Use this device as the TV screen"), press OK on Start and read the code. On the phone: Settings > Remote, enter the code, Connect. Messages go through an ntfy-compatible relay (default `https://ntfy.sh`, editable in Settings) and are end-to-end encrypted with a key derived from the code.
Anything you open on the phone then plays on the TV (switch "Play on TV"); the TV pill and the `#remote` page give play/pause, seek, volume, stop. Sites that refuse framing can't be shown on the TV.
