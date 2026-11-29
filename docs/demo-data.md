# Demo data for the pitching account

A complete, invented brand for showing Campaign Lens to a new client: **Solara**, a soft drink, on brand id `demo`. Nothing in it is real: the brand, the creators, the posts, the competitors and every number are made up.

## What is in it

- **26 creatives**: Brand Say and Others Say; videos, photos and a carousel; Instagram, Facebook and TikTok.
- **Every state the hub shows**: running and holding up, running and rated Poor (needs a new cut), wearing out (Good at launch, slipping now), boost ended, never boosted and ready to boost, under 10k impressions, and two repurposed cuts linked to their originals.
- **Paid results day by day** on Meta and TikTok, so week-by-week ratings and the wearing-out read work.
- **Organic results** per platform, with how each post grew.
- **7 creators** and one community post, for the Creators page.
- **4 campaigns**, three sign-off checklists (draft, with the media head, approved) and three repurposing tasks.
- **Pre-test scores** on every video, from the in-house engine, plus five finished pre-tests, one that did not finish and one deleted report.
- **Share of voice** for a "Soft drinks" category with five invented competitors, over six months.
- **Media Summary**: six months of plan against actual.

Ratings are not stored anywhere. Each creative's numbers are set so the database's own views rate it the way `scripts/demo/data.js` asks, against benchmarks the seed adds for the demo brand only. Other brands' benchmarks are not touched.

## Loading it

1. Run `server/demo/demo_seed.sql` in the Supabase SQL editor. It creates two functions and loads the data.
2. Deploy this branch so the artwork (`public/img/demo/`) and the brand logo are served.

After that:

```sql
select demo_seed();     -- load again from scratch, with dates counted from today
select demo_remove();   -- take all of it out (the brand and the login are kept)
```

Every date is counted back from the day it is loaded. The server runs `demo_seed()` once a night (with the other nightly work), so "running now" and "last week" stay true however long the account is kept. Reloading resets anything changed on the demo brand during a pitch: sign-offs, repurposing tasks and the seeded pre-tests. Pre-tests the demo login runs itself are kept.

## Changing it

Edit `scripts/demo/data.js` (the brand, creatives, creators and how each should come out), then:

```
node scripts/demo/build.js > server/demo/demo_seed.sql
python3 scripts/demo/images.py        # only if creatives were added or renamed
```

and run the new SQL.

## Things to know

- The post links are placeholders and do not open a real post.
- The images are drawn placeholders, not photographs or video. The play button has nothing to play.
- Heatmaps are not included on the seeded pre-test reports. Run a real pre-test from the demo login to show those.
- The demo brand has no ad accounts, so the sync never reads it.
- The demo login cannot add creatives: that would call the real scrapers.
