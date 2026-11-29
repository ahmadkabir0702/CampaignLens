# Activity panel

Long jobs show in one place on every page. A floating dock at the bottom right holds the Activity bell and, under it, the Ask Lens button for accounts that have Ask Lens.

- **The bell's badge** counts the jobs that are still running. A ring turns around the bell while anything runs.
- **After a job ends** with the panel shut, the badge turns red with the number finished, and the bell rings once. Opening the panel clears it.
- **The panel** opens beside the dock like a notification tray. A click elsewhere or Escape closes it.
- **When the Ask Lens panel is open**, the dock moves beside it and the Ask Lens button steps out.
- **Updates change only the row that moved.** A new step or percentage never redraws the card, so the bar slides instead of the card flashing.

| Job | Starts in Activity | Steps shown | When it ends |
|---|---|---|---|
| Pre-test | Once the video is uploaded and the test has started. Until then the upload dialog stays open (closing it asks whether to stop the upload). | Waiting to be scored, being scored and analysed (about 5 to 10 minutes), finishing the report | "Report ready" with **Open report**, or why it did not finish |
| New creative | Once the creative is queued. Until then the dialog cannot be closed. After it, the dialog's button is **Minimise**. | The worker's own steps: reading the post, downloading, analysing, saving, sending for its Pre-test Score, and retries | "Added as ID" with **Open** (on the same brand), or "Could not be added" (the email has the reason) |
| PDF | When Download PDF is pressed | Loading the heatmaps, taking stills from the heatmap video, drawing section n of m, saving | "Downloaded", cleared after a few seconds |

- Pre-tests and creatives are kept in the browser's storage for a day, so a reload or a new tab picks them up again. A PDF cannot continue after a reload.
- Checks: pre-tests every 15 seconds, a creative being worked on every 4 seconds, both slower while the tab is hidden.
- New route: `GET /api/add-creative/jobs/:id`. It returns the queued creative's state, step and percentage. Only for the person's own brands, and never the links or the worker's error text. The creative ID is given only once the creative is written.
- Code: `public/js/activity.js`, `public/css/activity.css` (dock and panel), and `public/js/chat-panel.js` (`buildToggle` puts the Ask Lens button in the dock).

## The PDF and the heatmaps

A PDF can't play the attention heatmap video, so the server takes six stills from it, spread evenly from start to end. They go in under "Where attention goes", with the time of each still.

- **Routes:** `GET /api/pretest-scores/jobs/:id/media/frames` gives the times. `media/file?k=frame0..5` gives each still. Code is in `server/brainsuite/frames.js` (ffmpeg).
- **Caching:** the video is read once per test, and the stills are kept in memory for 20 minutes.
- **Image types:** heatmap images are recognised by their first bytes, not by the content type the host sends.
- **Expired links:** a link that has run out is fetched again once, bypassing the cache.
- **Failures:** each one is logged as `[brainsuite] media file ...` with the reason.
- **Missing images:** an image that doesn't arrive is left out of the PDF. If none arrive, the section says so instead of standing empty.
- **Page breaks:** a list or table that doesn't fit the rest of a page continues on the next one, split between rows, instead of leaving half a page blank.
