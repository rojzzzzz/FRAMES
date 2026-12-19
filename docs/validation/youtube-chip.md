# YouTube board link chip

**Live:** `npm run verify:board` opened a temporary local board in headless Edge on Windows. Pasting a public YouTube link saved its thumbnail, title and channel. The chip used the light board theme in expanded view and the dark board theme after Compact view. Play on the board opened the provider player at the requested four-second timestamp. The player reached 5.36 seconds and closing it returned to the card.

```text
PREVIEW {"titleAndChannel":"YouTube Developers Live: Embedded Web Player Customization\nGoogle for Developers","duration":[],"thumbnail":1}
PLAYER https://www.youtube.com/embed/M7lc1UVf-VE?start=4&autoplay=1
PLAYBACK {"first":0,"later":5.364486}
PASS
```

**Tested:** `tests/browser/links.spec.ts` covers saving and reloading the duration supplied by a video page, opening and closing the embed, the external video link destination, and changing the layout and geometry of a saved card with incomplete metadata. The preview renders its image from the board asset store.

**Not verified:** the live sample did not expose duration in its preview metadata. To check a live duration badge, add a video whose watch page supplies its duration and inspect the expanded chip.
