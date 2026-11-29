# Cine-Nova web app

See the [project README](../README.md) for the complete feature summary, environment
variables, Firebase setup, server commands, API overview, and troubleshooting.

Built with native HTML, CSS, and JavaScript modules.

## Run locally

From the project root:

```sh
cd backend
npm ci
# On first setup only: copy .env.example to .env and configure server credentials.
npm start
```

Open http://localhost:5001/app/. Restart an existing backend process after updating
the project. This setup needs no frontend build or separate development server. Opening
index.html directly from the filesystem will not work; the app uses the backend's origin.

## Optional Vite workflow

Keep the backend running, then run from a second terminal at the repository root:

```sh
cd frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 3000
```

Open `http://localhost:3000/` for the complete app. Vite forwards `/api` requests to
`http://127.0.0.1:5001`; set `API_PROXY_TARGET` in the shell when the backend uses
another address. Server credentials stay in `backend/.env`.

The team's React source remains in `src/` and is available at
`http://localhost:3000/react-demo.html`. Its original setup notes are preserved in
[REACT-DEMO.md](REACT-DEMO.md). Both HTML entries are included in `npm run build`.
`npm run preview -- --port 3000` previews the build with the same API proxy;
the backend must still be running. `npm run lint` checks the React/Vite JavaScript.

## Features

- Movies and TV shows both have Trending, Now playing, Coming soon, and Categories
  tabs, with daily/weekly trending and media-specific genre/year/rating filters.
  TV Now playing lists shows airing
  in the next seven days; TV Coming soon lists new series with future premiere dates.
- The search icon defaults to Keywords, alongside Movies, TV shows, and People.
  Keyword search combines setting/theme tags, collected descriptions, and titles
  across movies and TV. Explicit aliases support terms such as New York and its
  Korean spelling. Result cards show match reasons and expandable matching descriptions.
  `Matched: Setting / theme` means a TMDb keyword-tag match, `Description` means a
  collected synopsis contains the query or an alias, and `Title` means a TMDb title
  search match. Multiple reasons can appear together. The setting/theme label does
  not guarantee that the story takes place in the searched location.
- Content search sorting offers Most relevant (default), Top rated, and Most popular.
  Changing sort resets page one; pagination, page size, new query submission,
  and content-tab switches retain it. People search has no rating sort control.
- Movie, TV, and people search, pagination, details, cast, filmographies, and YouTube trailers.
- A page-size selector offers 20, 40, or 60 items for paginated catalog
  and library lists. It defaults to 20, remembers the selection, and returns to page
  one when changed while preserving filters. Larger pages combine whole API pages;
  the final page or filtered API results may contain fewer items.
- Cine-Nova email/password registration and sign-in using the backend's Firebase integration.
- Google popup and phone SMS registration/sign-in through Firebase, with
  server token verification before accepting the session. Provider setup is required;
  see [the authentication guide](../backend/docs/accounts.md#google-and-phone-registration).
- Member-owned movie/TV favorites and watchlists, with personalized movie recommendations.
- Native movie/TV reviews with half-point ratings, editing, deletion, and cursor pagination.
- Read-only TMDb movie/TV reviews with author attribution, optional ratings, expandable
  text, original-review links, and separate pagination. Each review list starts
  with up to 10 reviews; More reviews appends the next 10 and disappears at the end.
  This also applies to Cine-Nova title reviews and My reviews. English reviews are shown
  with a note when the selected language has no reviews. Local reviews and My reviews
  remain specific to Cine-Nova; an external-review error does not prevent local editing.
- Search Top rated prioritizes titles with **30 or more TMDb ratings**, sorting
  that group by average rating before titles with fewer than 30 ratings. Lower-vote
  titles remain in the results and are also sorted by rating. Equal ratings are
  ordered by rating count, then existing relevance.
  Category Top rated instead **filters out** titles with fewer than 30 ratings.
  Both use TMDb rating counts, not written-review or Cine-Nova review counts.
- The language selector offers English, Korean, Japanese, Arabic, Chinese,
  French, Russian, and Spanish. It changes movie/TV metadata, not interface text.
  Unsupported saved languages reset to English; obsolete region preferences are
  discarded. Changing language preserves filters and resets the results page.
- Home and movie browsing use worldwide daily/weekly trending. Now-playing and
  upcoming lists use TMDb defaults without a release-region filter. The web app
  has no region selector. Interface text remains English.
- Loading, empty, and error states with retry actions.

Public catalog browsing needs a server-side TMDb credential. Accounts and reviews
also need Firebase credentials, enabled email/password authentication, and the
Firestore rules/indexes described in the backend documentation. Missing services
show an error without preventing access to other working features.

Sign in to Cine-Nova and add titles directly. The server uses its TMDb key for
catalog reads and saves each member's lists in Firestore. No TMDb account or approval
step is required. Movie and TV cards support Watchlist and Favorites actions.
Hover or keyboard focus explains the action. Successful saves update the saved
status and allow removal; failed requests leave the state unchanged.
Visible copies of the same title update together. Library cards
start with the current list selected; other catalog buttons offer idempotent adds
until a save is confirmed. Detail buttons also add to either list.
Remove titles from the corresponding library tab. Reviews and ratings belong
to Cine-Nova as well. There is no movie streaming or playback gate: signed-in
members do not need to watch 30% of a title before posting a review.

Missing or building Firestore review indexes use a member- or title-scoped fallback
query, so existing reviews remain accessible. My reviews shows a retryable error
when its request fails instead of claiming the member has no reviews. See the
[review storage guide](../backend/docs/reviews.md#firestore-setup).

## Search coverage

Description matching uses the server's collected catalog, not all TMDb descriptions.
The index is in memory and resets on restart. Keyword queries have bounded source
page counts; the UI reports incomplete results. Aliases are a maintained vocabulary,
not automatic translation. Movie/TV title rating and popularity sorts collect
accessible search pages before pagination (up to 500 upstream pages); broad queries
can take longer. See the [catalog and search guide](../backend/docs/catalog.md#keyword-search)
for cache, pagination, and coverage details.

## Files and session handling

- `index.html`: main HTML document and sign-in dialog.
- `app.mjs`: hash routing, pages, forms, and account actions.
- `api.mjs`: same-origin API requests, timeout handling, tab-scoped sessions, and token refresh.
- `phone-auth.mjs`: phone entry, SMS verification, resend cooldown, and cancellation.
- `social-auth.mjs`: lazy Firebase SDK loading, Google popup and phone/reCAPTCHA authentication, and error messages.
- `ui.mjs`: escaped rendering helpers, cards, pagination, and image URLs.
- `pagination.mjs`: groups API pages for the selected display size.
- `preferences.mjs`: supported metadata languages, safe defaults, and worldwide trending selection.
- `styles.css`: app stylesheet.
- `vite.config.js`: optional development/preview API proxy and build entries.
- `react-demo.html` and `src/`: the team's preserved React demo.

Firebase session tokens are kept in memory and sessionStorage for the current tab;
TMDb application credentials stay on the server. Only metadata preferences use
localStorage. Signing out attempts server-wide token revocation and always clears
the current browser session. Third-party API strings are escaped before rendering.

Run `cd backend && npm test` for backend and frontend API/helper checks. Browser
verification should cover both real public catalog requests and mocked account
flows without creating accounts or changing external lists.

The local web app is served from a sibling `frontend` directory. The existing
backend-only Docker image does not bundle this directory. Compose runs a separate
frontend container at `http://localhost:3000/` with an API proxy to the backend.
See the [container setup](../README.md#docker-and-deployment) for configuration.
No site has been published or hosted.
