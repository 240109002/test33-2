# Round 20 (test22)

1. **"Change program" window no longer blinks.** The window was animated twice: by a CSS animation and by
   `js/motion.js`. The script reset the opacity to 0 while the CSS animation had already shown the window, so it
   appeared, vanished for a moment and appeared again. The CSS animations of windows are removed; `motion.js` is the
   only one that animates them (checked frame by frame: opacity now only rises).
2. **What if?** The sentences "A score of … meets the … threshold …" are removed. The pill (Grant / Paid / Below) and
   the scale with the thresholds show the result; a sentence remains only when there is nothing to draw (the program
   does not accept the subject pair, or no thresholds are published). The result box no longer keeps empty space.

Only frontend files changed (`css/main.css`, `js/dashboard.js`); backend tests unchanged at 79/79.
