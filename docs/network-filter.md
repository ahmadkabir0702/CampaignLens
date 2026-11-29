# Working behind a company web filter

Some company networks have not approved Campaign Lens yet. Unilever's Zscaler is one of them. On those networks the filter first shows a "continue at your own risk" page. Clicking through opens the site, but that approval runs out after a while. After that, the filter answers the page's own data requests with a redirect to its warning page. The browser refuses to follow that redirect, so the request fails and the page shows "Failed to fetch".

## What the app does about it

`public/js/netguard.js` loads before every other script on the main page. It wraps `fetch` for requests to Campaign Lens only.

1. If a read request (GET or HEAD) fails at the network, it waits 1.2 seconds and tries once more. Short drops never reach the person.
2. If the request still fails, a quick check of `/api/health` works out why:
   - **filter**: the health check came back as a redirect, as an empty opaque response, or as a page that isn't JSON.
   - **offline** or **blocked**: there was no answer at all.
   - **ok**: the connection is back, so a read is simply sent again.
3. **Filter:** a banner asks the person to continue. Continue opens `/net-ok.html` in a small window. That window passes through the filter's warning page, where the person clicks continue. Once it reaches Campaign Lens, the window tells the main page and closes. The main page then re-sends every request that was waiting and carries on where it was, with no reload and nothing lost. If the browser blocks the window, the page reloads instead.
4. **Offline or blocked:** a banner with Try again. Only read requests wait to be re-sent. Saves get their error straight away, as before.
5. Some filters answer with their own HTML page instead of a redirect. An HTML answer to an `/api/` request that mentions a known filter is treated the same way.

A request the filter turned away never reached Campaign Lens, so re-sending a save or an upload in that case does not do it twice. A request that may have reached the server is re-sent only if it just reads.

Waiting requests give up after 15 minutes. After that they fail with "Failed to fetch" as they did before.

## Other changes

- **Fonts:** Onest is now served from `/fonts/` (fontsource 5.3.1, OFL licence in `public/fonts/OFL-onest.txt`). Before, it came from Google Fonts, which filters often block or slow down.
- **Login check:** `/net-ok.html` is excluded from the login check in `server.js`. That way the small window always lands on it, even if the session has lapsed.

## The real fix

All of this only softens the problem. Two things remove it:

- Unilever IT adds the Campaign Lens domain to the Zscaler allowlist.
- The domain is submitted for categorisation with the filter vendors, for example Zscaler's site review.

Once the domain is allowed, the banner never shows.
