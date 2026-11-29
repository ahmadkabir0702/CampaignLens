# Activity panel

Long jobs show in one place, bottom right, on every page: a pill while minimised ("3 in progress"), a list when open. The sidebar's Activity button opens it and counts the jobs still running.

| Job | Starts in Activity | Steps shown | When it ends |
|---|---|---|---|
| Pre-test | Once the video is uploaded and the test has started. Until then the upload dialog stays open (closing it asks whether to stop the upload). | Waiting to be scored, being scored and analysed (about 5 to 10 minutes), finishing the report | "Report ready" with **Open report**, or why it did not finish |
| New creative | Once the creative is queued. Until then the dialog cannot be closed. After it, the dialog's button is **Minimise**. | The worker's own steps: reading the post, downloading, analysing, saving, sending for its Pre-test Score, and retries | "Added as ID" with **Open** (on the same brand), or "Could not be added" (the email has the reason) |
| PDF | When Download PDF is pressed | Loading the tools and heatmaps, drawing section n of m, saving | "Downloaded", cleared after a few seconds |

- Pre-tests and creatives are kept in the browser's storage for a day, so a reload or a new tab picks them up again. A PDF cannot continue after a reload.
- Checks: pre-tests every 15 seconds, a creative being worked on every 4 seconds, both slower while the tab is hidden.
- New route: `GET /api/add-creative/jobs/:id`. It returns the queued creative's state, step and percentage. Only for the person's own brands, and never the links or the worker's error text. The creative ID is given only once the creative is written.
- Code: `public/js/activity.js`, `public/css/activity.css`.
