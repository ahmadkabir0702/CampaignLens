# The in-house pre-test engine

Campaign Lens can score a pre-test itself. It is a trial: on for one account, off for everyone else, and it does not replace the scoring service.

- An account with the engine switched on has its pre-tests scored in-house. Nothing is sent to the scoring service and none of its quota is used.
- Every other account works exactly as before.
- The report is the same report. The engine's result has the same shape as the scoring service's, so the objective scores, Sound, the PDF and Ask Lens read it unchanged. It adds three things the other report does not have (see "What the report adds").

Code: `server/engine/`. Pass marks and weights: `server/engine/score.js`. Tests: `tests/engine.test.js`.

## Switching it on

1. Run `server/049_own_pretest_engine.sql` in the Supabase SQL editor. It adds the account switch (off for everyone), an `engine` column on pre-tests and the `lens_media` table for heatmaps. It also turns the switch on for the login `khalid` if that login exists.
2. Or use Admin: open the login, and under **Trial** turn on **In-house pre-test engine**. The same switch turns it off.
3. The engine needs what pre-tests already use: temporary storage (the four `R2_` variables), Redis, and `GEMINI_API_KEY` on the service that runs the worker. No new keys.

Optional settings:

| Variable | Default | What it does |
|---|---|---|
| `ENGINE_DAILY_CAP` | 60 | In-house pre-tests a day, across all accounts on the engine |
| `ENGINE_MODEL` | same as `GEMINI_MODEL` | The model used for locating and judging |

A brand tested in-house needs no business group or category, so a new client's brand can be tested as soon as it exists. The form hides those fields and the language field for accounts on the engine.

## How a video is scored

1. **Measured from the file** (ffmpeg): length, shape, every scene change, how much moves between frames.
2. **Located.** Up to fifty stills are taken: every half second for the first three seconds, then evenly to the end. On each, the model draws a box around the brand (logo or name), the product, every face, every block of on-screen text and any call to action, and reads the text.
3. **Attention model** (`attention.js`). For four frames a second it predicts where people look, from what eye-tracking research keeps finding: contrast in brightness and colour, movement, faces, on-screen words and a pull toward the centre. The brand and the product get no boost of their own. They earn attention by being large, contrasting, moving, central or next to a face, which is what makes "attention on the brand" a fair test. It is a prediction, not a recording of real viewers, and the report says "predicted".
4. **Judged.** The model watches the whole video with sound and answers a fixed set of questions on a 0 to 3 scale (the opening, made for the feed, memorable, the brand's role, one clear message, feeling, payoff, music, benefit shown, proof, and two more when a key message is given). Each answer comes with what was seen and when. Sinhala, Tamil and English are all read.
5. **Scored** (`score.js`). The model never gives a score out of 100 and never does arithmetic. Code turns the evidence into about thirty checks against fixed pass marks, then into category scores and a total. The same evidence always gives the same score.
6. **Heatmap.** The attention frames are laid over the video and kept with four stills (the opening, the brand at its clearest, the product at its clearest, the last scene) and six evenly spaced frames for the PDF.

A 30 second video takes about one to two minutes.

### Categories and the total

| Category | Share of the total | What it covers |
|---|---|---|
| Attention | 30% | The opening, no dead stretches, scene pace, a clear focal point, made for the feed, memorable |
| Branding | 30% | Brand and product early, attention on each, time on screen, ending on the brand, the brand's role in the story |
| Processing Ease | 20% | Text readable in time, not too much text, clear of the app's buttons, works with sound off, one message, shape and length for the placement, key message checks |
| Emotional Engagement | 20% | Feeling, people on screen, payoff, music |
| Persuasion | not in the total | Reasons given, benefit shown, proof, call to action. Counts in the consideration and conversion scores, as before |

The three objective scores are worked out from these categories exactly as they are for the scoring service (`MIX` in `server/lens/score.js`), with Sound at 5%.

Creator content is judged a little more gently on how early the brand shows (five seconds, not three, and a lower weight).

Each placement has its own rules for shape, length, scene pace and the areas the app covers with its own buttons and caption (`PLACE` in `score.js`).

## What the report adds

- **What people take away.** One sentence on what a viewer would say the ad was about, next to the key message that was intended.
- **Attention, second by second.** The share of predicted attention on the brand, the product, people and on-screen text through the video.
- **Fixes with a time.** Each check to improve says what was seen and when ("The brand first appears at 7s"), not a general tip.
- **Text and logo clear of the app's buttons.** A check for anything sitting under the platform's own interface.

## What it is and is not

- The scores are predictions from the creative itself, before any spend. They are not performance results.
- The pass marks are starting values, set from published guidance for short social video. They have not yet been checked against real results. The plan is to tune them against hook and hold rates as in-house tests build up; until then, treat a score as a structured read of the creative, strongest when comparing versions of the same idea.
- Two steps depend on the model: locating things on the stills, and the judged answers. Both are constrained (fixed questions, fixed scales, boxes checked in code), but a logo the model misses is a logo the score misses.

## Storage, cost and limits

- The uploaded video is deleted from temporary storage as soon as it is scored, as before.
- The heatmap video and stills are kept in `lens_media` (a few megabytes a test) and deleted when the report is deleted or expires.
- Cost is about $0.10 to $0.15 a test: the existing video analysis, one pass over the stills and one judging pass.
- The daily limit is separate from the scoring service's (`ENGINE_DAILY_CAP`).

## Not included yet

- Tracked creatives are still scored by the scoring service where a brand has auto-scoring on. The engine runs on pre-tests only.
- Photos and carousels.
