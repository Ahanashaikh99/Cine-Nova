# Cine-Nova

Cine-Nova is a movie and TV discovery web app with an Express API. It combines
TMDb catalog data with Firebase accounts, personal favorites and watchlists,
movie recommendations, and community reviews.

The main frontend uses native HTML, CSS, and JavaScript modules. The backend serves
both the API and the web app, so the standard local setup needs no separate frontend
installation, build step, or development server. An optional Vite workflow also
supports the app and the team's preserved React demo; see the
[frontend development instructions](frontend/README.md#optional-vite-workflow).

## Contents

- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Running and stopping the server](#running-and-stopping-the-server)
- [Features](#features)
- [Search behavior and limits](#search-behavior-and-limits)
- [API overview](#api-overview)
- [Project structure](#project-structure)
- [Tests and verification](#tests-and-verification)
- [Troubleshooting](#troubleshooting)
- [Docker and deployment](#docker-and-deployment)
- [Detailed documentation](#detailed-documentation)

## Quick start

Requirements:

- Node.js **22 or later**, with npm.
- A TMDb application read access token or API key for live catalog browsing.
- Firebase Authentication and Firestore for accounts, saved collections, and local reviews.

From the repository root, on macOS or Linux:

```sh
cd backend
npm ci
# First setup only; preserve an existing configuration.
if [ ! -f .env ]; then cp .env.example .env; fi
```

On Windows PowerShell, use the same `cd backend` and `npm ci` commands, then:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
```

Edit `backend/.env` and set a TMDb credential. For catalog browsing, this is the
minimum configuration:

```dotenv
PORT=5001
TMDB_READ_ACCESS_TOKEN=your_tmdb_read_access_token
```

Alternatively, set `TMDB_API_KEY`. If both are present, the read access token wins.
Do not add credentials to frontend files. Configure Firebase below to enable all
member features.

Start the server from `backend`:

```sh
npm start
```

| Address | Purpose |
| --- | --- |
| `http://localhost:5001/app/` | Web app |
| `http://localhost:5001/` | API index and server status |
| `http://localhost:5001/api/health` | Firestore connectivity check |

Open `/app/`, not `frontend/index.html` directly. A `503` from `/api/health` means
Firestore is unavailable or unconfigured; it does not necessarily mean the web
server or public catalog is unavailable.

## Configuration

### Environment variables

Use [backend/.env.example](backend/.env.example) as the starting point.

| Variable | Used for | Default or requirement |
| --- | --- | --- |
| `PORT` | HTTP server | `5001` |
| `TMDB_READ_ACCESS_TOKEN` | TMDb application authentication | Preferred catalog credential |
| `TMDB_API_KEY` | Alternative TMDb credential | Required if no read access token is set |
| `TMDB_TOKEN` | Legacy read access token alias | Used when `TMDB_READ_ACCESS_TOKEN` is absent |
| `FIREBASE_WEB_API_KEY` | Firebase email/password and browser authentication | Required for member authentication |
| `FIREBASE_PROJECT_ID` | Firebase project selection and browser configuration | Use the same project as the Admin credential |
| `FIREBASE_AUTH_DOMAIN` | Google and phone browser authentication | Defaults to `<project-id>.firebaseapp.com` |
| `FIREBASE_APP_ID` | Firebase Web app configuration | Set to the Web app's app ID |
| `GOOGLE_APPLICATION_CREDENTIALS` | Admin SDK credential file | Absolute path, when using a service account outside the project |
| `TMDB_CACHE_TTL_SECONDS` | Public upstream response cache | `300` seconds |
| `TMDB_TIMEOUT_MS` | Individual TMDb request timeout | `10000` milliseconds |

The Admin SDK uses `backend/serviceAccountKey.json` when that file exists.
Otherwise, it uses Application Default Credentials, including the file specified
by `GOOGLE_APPLICATION_CREDENTIALS`. Setting a project ID alone does not provide
an Admin credential. Keep `.env` and service account files out of Git.

### Firebase setup for member features

1. Create or select a Firebase project and register a Web app.
2. Copy its Web configuration into the variables above.
3. Enable **Email/Password** in Firebase Authentication. Signup requires at least
   eight password characters; any additional Firebase project policy also applies.
4. Configure the Admin SDK using a service account file or Application Default Credentials.
5. Create the **`(default)` Cloud Firestore database** in the same project and enable
   the Cloud Firestore API. Authentication setup alone does not create this database.
6. Apply [firestore.rules](backend/firestore.rules) and
   [firestore.indexes.json](backend/firestore.indexes.json).

With the Firebase CLI installed and authenticated, run the following from
`backend`, replacing `YOUR_FIREBASE_PROJECT_ID` with your actual project ID:

```sh
firebase login
firebase deploy --only firestore:rules,firestore:indexes --project YOUR_FIREBASE_PROJECT_ID
```

This command updates the selected Firebase project's rules and indexes. The
repository already contains `firebase.json`; initialization is not required.
The rules deny direct browser Firestore access because this app accesses the
database through its authenticated backend. Admin access depends on the service
account's IAM permissions. Allow newly deployed indexes to finish building.
See [Firebase's index deployment documentation](https://firebase.google.com/docs/firestore/query-data/indexing).

### Google and phone sign-in

- **Google:** enable the Google provider, set its support email, and authorize the
  development or deployed hostname. The UI uses a popup and verifies the returned
  Firebase token through the backend. See [Google sign-in setup](https://firebase.google.com/docs/auth/web/google-signin).
- **Phone:** enable the Phone provider, configure allowed SMS regions, and use an
  authorized hosted domain. The flow uses reCAPTCHA, a country-code-prefixed phone
  number, a six-digit code, and a 60-second resend cooldown. Firebase does not allow
  `localhost` as the hosted domain for phone authentication. Use Firebase's fictional
  phone numbers for development under its documented requirements.
  See [phone authentication setup](https://firebase.google.com/docs/auth/web/phone-auth).
- Real verification SMS requires the **Blaze** plan and is subject to quotas and
  charges. See [Firebase Authentication limits](https://firebase.google.com/docs/auth/limits).

Restart the backend after changing configuration. Enabling a provider or running
this app does not automatically configure billing, authorized domains, or SMS regions.

## Running and stopping the server

All commands in this section run from `backend`.

| Command | Purpose |
| --- | --- |
| `npm start` | Start `server.js` |
| `npm run dev` | Run the backend with nodemon for development |
| `npm test` | Run the automated test suite |
| `npm run test:search` | Run the original movie-search HTTP tests |
| `npm run test:tmdb` | Run the core TMDb client tests |
| `npm run verify:live` | Run live TMDb checks using configured credentials |

Stop the foreground server with **Ctrl+C**. To restart, stop it and run `npm start`
again. Use `npm ci` again when dependency manifests change. Frontend changes appear
after a browser refresh; backend changes require a restart unless nodemon handles them.

To use another port on macOS or Linux:

```sh
PORT=5002 npm start
```

On Windows PowerShell:

```powershell
$env:PORT = '5002'
npm start
# After stopping the server, remove the temporary override if desired:
Remove-Item Env:PORT
```

The web app will then be at `http://localhost:5002/app/`. You can also edit `PORT`
in `.env` for a persistent setting.

`scripts/run-local.js` is an optional dependency-cache helper for synchronized
folders. The standard commands above are the primary startup path. The legacy
PowerShell wrapper references `*:local` npm scripts that are not currently defined
in `package.json`; use `npm start` or `npm run dev` instead.

## Features

### Home, movies, TV shows, and categories

| Area | Implemented behavior |
| --- | --- |
| Home / Discover | Featured movie, daily/weekly trending, and now-playing movies |
| Movies | Trending, Now playing, Coming soon, and Categories tabs |
| TV shows | The same four browsing tabs, with TV-specific feeds and genres |
| Trending | Worldwide daily or weekly lists; the UI defaults to This week |
| Movie Now playing / Coming soon | Theatrical current and upcoming movie lists from TMDb |
| TV Now playing | Shows airing within the next seven days |
| TV Coming soon | New series with a known premiere date from tomorrow, using UTC; upcoming seasons of existing series are not included |
| Categories | Genre, release/first-air year, minimum rating, and sort filters; the top-level Categories link opens movie categories |
| Category sorting | Most popular, Top rated, and Newest first |

**Category Top rated includes only titles with at least 30 TMDb ratings.** Other
category sorts require at least 50 ratings when a minimum-rating filter is set.
This differs from the search sorting behavior below, which retains lower-vote titles.

### Search and sorting

The search icon opens **Keywords** by default. Search tabs are:

| Tab | Search scope |
| --- | --- |
| Keywords | Movie and TV settings/themes, collected descriptions, and title matches |
| Movies | Movie titles, including translated and alternative titles supported by TMDb |
| TV shows | TV titles |
| People | Actors, directors, and other people in TMDb |

Keyword search combines TMDb keyword tags, description matches from the server's
collected catalog, and title matches. Explicit aliases connect terms such as the
Korean spelling of New York with **New York / New York City / NYC**. Edit
[searchAliases.json](backend/config/searchAliases.json) to extend this vocabulary.
The **Matched:** line on each keyword result explains how the title was found:

| Card label | Matching criterion |
| --- | --- |
| `Setting / theme` | The title has at least one TMDb keyword tag returned by the keyword-name search for the query or its configured alias |
| `Description` | A collected synopsis contains the query or a configured alias, after Unicode, whitespace, and case normalization |
| `Title` | The title was returned by TMDb's movie or TV title search |

For example, a New York keyword tag can match a film even when its title and
synopsis do not mention New York. `Setting / theme` is a display label for keyword
tag matches, not an independent check of the story's setting; tags can describe
other subjects too. A card can show multiple reasons. **Matching description**
expands the collected synopsis that matched. See the
[matching logic](backend/clients/tmdbKeywordSearch.js) and
[card labels](frontend/ui.mjs).

Keywords, Movies, and TV shows results have these sorting options:

| Option | Behavior |
| --- | --- |
| **Most relevant** | Default; uses existing keyword relevance or TMDb title-search order |
| **Top rated** | Titles with **30 or more ratings first**, ordered by average rating; titles with fewer than 30 follow, also ordered by rating |
| **Most popular** | Descending TMDb popularity score |

Top rated breaks equal-rating ties by rating count, then retains the existing order.
Unrated or missing scores go last within their group. The 30-rating count is TMDb's
rating count, not the number of written reviews or Cine-Nova reviews.

Changing sort returns to page one. Sort survives content-tab switches, search
submission, page-size changes, and pagination. People search has no content-rating
sort selector. Sorting is applied before pages are sliced.

### Pagination and languages

- Catalog and library lists offer **20 / 40 / 60 items per page**, defaulting to 20.
  The preference is remembered locally; changing it resets the page and preserves filters.
- Metadata languages: **English, Korean, Japanese, Arabic, Chinese, French, Russian,
  and Spanish**. Language changes preserve filters and reset the page.
- Language selection changes catalog metadata, not the English interface text or
  the region of the trending list. The web UI has no release-region selector.
- Loading, empty, and retry/error states are included.

### Detail pages and people

Movie details include the synopsis, genres, release date, runtime, TMDb rating and
rating count, cast, trailers, and similar/recommended movies. TV details include
series status, seasons/episode counts, cast, genres, and trailers.

People pages show a biography, profile information, and combined movie/TV credits.
The UI deduplicates credits by media type and title ID and orders them by rating count.
Trailers open YouTube. Full movies and episodes are not streamed by this app.

### Accounts, favorites, and watchlists

Email/password, Google, and phone sign-in share the same Cine-Nova account/session
flow. Google and phone verification can create a new Firebase user on first use.

- Add movies or TV shows to Watchlist and Favorites.
- Buttons expose their action on hover/focus and update after a successful save.
- My library separates Watchlist and Favorites, each with Movies / TV shows switches.
- Saved items can be removed. The two lists are independent and survive sign-out
  and server restarts because they are stored per member in Firestore.
- Saved entries retain their snapshot language; changing the catalog language does
  not rewrite existing saved entries.
- No TMDb user account or linking step is required. Catalog reads use the server's
  TMDb application credential.
- The account page supports **Sign out of all devices**. Local tab state is cleared
  even if the server revocation request fails.

### Personalized recommendations

The **For you** library tab recommends movies from Favorites, Watchlist, or both.
It combines TMDb Similar and Recommendations responses from up to ten seed movies,
weights favorites more heavily, and removes saved films found in the loaded lists.
Cards explain which saved movie contributed to the suggestion.

Recommendations currently use movies, not saved TV shows. The service reads up to
five pages of each saved list. Incomplete inputs or upstream failures are disclosed;
very large collections can leave some saved titles in the recommendation results.
An empty library produces an empty state rather than fabricated personalized results.

### Reviews and ratings

| Feature | Cine-Nova reviews | TMDb reviews |
| --- | --- | --- |
| Read | Public title reviews and average rating | External read-only reviews |
| Write | Signed-in users can create, edit, or delete their own entry | Not supported by this UI |
| Rating | 1–10 in 0.5 steps; text optional | Displayed when present |
| Text | Up to 5,000 Unicode characters | Expandable full text and original-review link |
| Pagination | Initially 10; More reviews appends 10 | Initially 10; More reviews appends 10 |

Each member has one Cine-Nova review/rating per movie or TV title. **My reviews**
lists the member's entries, ten at a time, and links back to editing. Cine-Nova
averages are stored separately from TMDb ratings and do not change TMDb's `vote_average`.
Review submission requires sign-in, a valid title, and a rating; there is no
watch-time or 30%-playback requirement.

When no TMDb reviews exist in the selected language, the app tries English and
shows a language notice. An external-review failure does not prevent local review
editing. More reviews disappears when there are no further entries.

If a Firestore review index is missing or still building, list queries fall back
to fetching and sorting reviews for the same member or title. This keeps existing
reviews visible without a migration. Other database failures show an error and
retry action rather than an empty list. The fallback reads all matching entries,
so the supplied indexes remain preferable as the collection grows.

## Search behavior and limits

- Description search covers **collected catalog data**, not every TMDb description.
  The in-memory index holds up to 20,000 localized movie/TV records and resets on
  server restart or cache clearing. Fresh servers seed popular movie/TV pages.
- Aliases are an explicit vocabulary, not automatic translation of arbitrary queries.
- Keyword-name lookup reads at most two pages per term; each title or tagged source
  reads at most five pages. The UI reports partial/truncated results. Keyword sorts
  operate on the collected result set.
- Keyword snapshots last five minutes and deduplicate by media type and ID.
- Movie/TV title Top rated and Most popular collect accessible search pages before
  sorting, up to 500 upstream pages / 10,000 results. Broad first-time searches can
  take longer; the frontend allows up to two minutes for sorted requests.
- Public upstream responses normally use a five-minute cache and a ten-second
  per-request timeout. Authentication, private libraries, and local reviews are not
  served from that shared public cache.
- A movie title-search request without TMDb credentials can show clearly marked
  local demo results. Other live catalog features still require a valid credential.

## API overview

Base URL: `http://localhost:5001`. Protected routes use
`Authorization: Bearer <Firebase ID token>`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/search/keywords?query=New%20York&sort=relevance` | Keyword search across movies and TV |
| GET | `/api/search?query=Inception&sort=vote_average` | Movie title search |
| GET | `/api/tv/search?query=Dark&sort=popularity` | TV title search |
| GET | `/api/people/search?query=Tom%20Hanks` | People search |
| GET | `/api/movies/trending?time_window=week` | Trending movies |
| GET | `/api/tv/trending?time_window=day` | Trending TV |
| GET | `/api/movies/now-playing`, `/api/movies/upcoming` | Movie collections |
| GET | `/api/tv/now-playing`, `/api/tv/upcoming` | TV collections |
| GET | `/api/discover?type=tv&genre=18&sort=vote_average` | Category filters; `type=movie` also supported |
| GET | `/api/genres?type=movie` | Movie or TV genre names and IDs |
| GET | `/api/movies/:id`, `/api/tv/:id` | Title details |
| GET | `/api/people/:id`, `/api/people/:id/credits` | Person details and credits |
| GET | `/api/movies/:id/similar`, `/api/movies/:id/recommendations` | Related movies |
| GET | `/api/movies/popular?region=KR` | Regional releases ranked by global popularity; API-only |
| GET | `/api/auth/config` | Public Firebase browser configuration |
| POST | `/api/auth/signup`, `/api/auth/login`, `/api/auth/refresh` | Email/password sessions and token refresh |
| GET / POST | `/api/auth/me` / `/api/auth/logout` | Verified identity / revoke sessions |
| GET | `/api/account` | Signed-in identity |
| GET | `/api/account/{favorite,watchlist}/{movies,tv}` | Member-owned saved lists |
| POST | `/api/account/favorite`, `/api/account/watchlist` | Add/remove saved items |
| GET | `/api/account/recommendations?source=all` | Personalized movie recommendations |
| GET | `/api/reviews/:mediaType/:tmdbId` | Cine-Nova title reviews |
| GET | `/api/reviews/:mediaType/:tmdbId/summary` | Cine-Nova rating average and count |
| GET / PUT / DELETE | `/api/reviews/:mediaType/:tmdbId/me` | Read/save/delete my review |
| GET | `/api/reviews/mine` | My reviews |
| GET | `/api/movies/:id/reviews`, `/api/tv/:id/reviews` | Read-only TMDb reviews |

Brace notation in the table denotes alternative path segments, not literal braces.
Catalog lists generally accept `page` and `language`; see the detailed API guides
for endpoint-specific validation and pagination limits.

Example public request:

```sh
curl --get 'http://localhost:5001/api/search/keywords' \
  --data-urlencode 'query=New York' \
  --data-urlencode 'sort=vote_average' \
  --data-urlencode 'language=en-US'
```

### Standalone TMDb account client

The [TMDb account client](backend/clients/tmdbAccount.js), exported through
[backend/tmdbClient.js](backend/tmdbClient.js), also provides these low-level methods:

| Capability | Client methods |
| --- | --- |
| TMDb authentication session | `createRequestToken`, `createSession`, `deleteSession` |
| Account details | `getAccountDetails` |
| Favorites | `getFavoriteMovies`, `getFavoriteTv`, `addFavorite` |
| Watchlists | `getWatchlistMovies`, `getWatchlistTv`, `addToWatchlist` |
| Custom lists | `getAccountLists` |
| Existing TMDb ratings | `getRatedMovies`, `getRatedTv`, `getRatedTvEpisodes` |

These methods require TMDb user authorization/session credentials where applicable
and bypass the public response cache. They are separate from the Firebase-backed
`/api/account` routes above. The web app does not expose a TMDb connection flow,
create TMDb accounts, or synchronize member favorites, watchlists, or reviews with
TMDb. A Cine-Nova account is sufficient for all current member features.
See [the account guide](backend/docs/accounts.md#removed-tmdb-connection-flow).

## Project structure

```text
Cine-Nova/
  README.md                  Feature summary and startup guide
  docker-compose.yml         Backend API and frontend development containers
  backend/
    server.js                Main Express server and frontend hosting
    .env.example             Configuration template
    tmdbClient.js            Shared TMDb client, validation, and cache
    clients/                 Catalog, keyword search, and sorting helpers
    routes/                  Public and authenticated HTTP endpoints
    services/                Authentication, libraries, recommendations, reviews
    config/                  Firebase configuration and keyword aliases
    middleware/              Auth checks, rate limiting, and error handling
    firestore.rules          Backend-only Firestore access policy
    firestore.indexes.json   Review query indexes
    docs/                    Detailed API, setup, and schema guides
    test/ and tests/         Automated tests
    scripts/                 Live checks and optional local-run helpers
  frontend/
    index.html               Main HTML document
    app.mjs                  Hash routes, views, forms, and actions
    api.mjs                  Requests, session storage, and token refresh
    ui.mjs                   Cards, escaping, reviews, and pagination markup
    pagination.mjs           20/40/60-item page grouping
    preferences.mjs          Supported metadata languages and trending defaults
    social-auth.mjs          Google and phone SDK integration
    phone-auth.mjs           Phone verification screen
    styles.css               App stylesheet
    vite.config.js           Optional Vite entries and API proxy
    react-demo.html          Entry point for the preserved React demo
    src/                     Team React demo source
```

Session tokens use memory and `sessionStorage` for the current tab. Language and
page-size preferences use `localStorage`. Private ownership comes from the verified Firebase
token; client-supplied user IDs cannot select another member's data. Passwords are
not stored in Firestore. Google/phone SDK configuration is public; Admin credentials
and TMDb secrets remain on the server.

## Tests and verification

From `backend`:

```sh
npm test
```

Tests cover client validation/caching, search and sorting, the 29/30-rating boundary,
pagination, frontend routing, authentication, member isolation, recommendations,
and reviews. They use mocked providers and local HTTP servers; they do not create
real accounts, send SMS, or modify external collections. The environment must allow
local test servers to bind a port.

For a focused search check:

```sh
node --test test/search-sort.test.js test/keyword-search.test.js test/browse.test.js
```

For real public TMDb checks:

```sh
npm run verify:live
```

This requires network access and a configured TMDb credential and writes
`backend/docs/live-verification.json`. It verifies the original core movie client
and example API, not every current feature or Firebase configuration.

`npm run test:postman` is also declared, but its script requires **Newman**, which
is not currently included in `package.json`. It is not part of the standard
`npm ci` + `npm test` workflow.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| The browser shows API JSON | Open `/app/` instead of `/` |
| `/app/` returns 404 | Run `backend/server.js` through `npm start`; keep the sibling `frontend` directory present |
| `EADDRINUSE` | Stop the existing server or choose another `PORT` |
| `Cannot find module` | Run `npm ci` from `backend`; verify Node.js is 22+ |
| Missing credentials or only demo movie results | Configure the TMDb credential in `backend/.env`, then restart |
| Login unavailable | Check Firebase Web API key, Admin credentials, project consistency, and provider enablement |
| Google popup fails | Check popup permissions and Firebase authorized domains |
| Phone/reCAPTCHA/SMS fails | Check the hosted domain, Phone provider, SMS regions, billing, and provider quota |
| `/api/health` returns 503 | Check Firestore configuration and connectivity; `/` still checks basic server availability |
| `LIBRARY_NOT_CONFIGURED` | Create the default Firestore database and enable its API |
| `LIBRARY_ACCESS_DENIED` | Check the Admin credential's Firestore IAM permissions |
| `REVIEW_INDEX_REQUIRED` | Deploy `firestore.indexes.json` and wait for indexes to become ready |
| HTTP 401 on private features | Sign in again; the token may be expired or revoked |
| A keyword match is missing | Review description coverage and aliases; try a narrower term or its English name |
| Top rated shows a lower-scoring title first | Search prioritizes titles with at least 30 TMDb ratings |
| Updated behavior is not visible | Restart the backend and refresh the browser |

## Docker and deployment

Compose runs the backend API at `http://localhost:5001` and the Vite frontend at
`http://localhost:3000`. The frontend proxies `/api` requests to `backend:5000`
inside the Compose network. From the repository root:

```sh
docker compose up --build backend frontend
```

Compose reads `backend/.env`, but credential files such as `serviceAccountKey.json`
are excluded from the image. A container needs its own mounted credential/ADC setup
for Firebase; a host-only credential path is not automatically available inside it.
The backend image still uses only the `backend` build context, so its `/app/` route
does not include the sibling frontend. Use port 3000 with Compose, or the standard
local setup at `http://localhost:5001/app/`.

The Compose frontend runs Vite's development server. This is a development setup,
not a production deployment. Production hosting must serve the app and API, supply
server credentials, and configure the hosting origin and Firebase authorized domains.

## Detailed documentation

- [Frontend behavior and files](frontend/README.md)
- [Authentication and saved collections](backend/docs/accounts.md)
- [Catalog, TV, keyword search, sorting, and recommendations](backend/docs/catalog.md)
- [Reviews and ratings](backend/docs/reviews.md)
- [Firestore data model](backend/docs/schema.md)
- [Core TMDb client handoff guide](backend/docs/TMDb%20API%20Handoff%20Guide.md)

The core client handoff guide and `examples/server.js` describe the original movie
integration. Use this README and the current route guides for the main app's URLs
and feature behavior.
