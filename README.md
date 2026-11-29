# Cine-Nova

A movie and TV discovery app powered by TMDb, with personal watchlists,
favorites, recommendations, and community reviews.

## Features

- Search movies, TV shows, and people by title, name, or keyword.
- Browse daily/weekly movie and TV trends, now-playing movies, and upcoming releases.
- View title details, trailers, cast, actor biographies, and filmographies.
- Filter by genre, year, and rating; sort by relevance, popularity, or rating.
- Sign up and sign in with email/password, Google, or phone through Firebase.
- Save movies and TV shows to your favorites and watchlist.
- Create, edit, and delete reviews and ratings; read TMDb reviews and load more in batches of 10.
- Browse catalog metadata in nine languages, including Hindi, and choose 20, 40, or 60 items per page.

Member data is stored per Firebase user. No TMDb account connection is required.

## How titles are selected

- **Trending movies and Trending TV shows** each show up to six titles in the order
  returned by TMDb's worldwide trending feed for that media type. Each list defaults
  to **This week**. Choose **Today** to see the daily ranking for that list.
  The language setting changes the catalog text when translations are available.
- **For you** uses up to ten titles from your favorites and watchlist to find related
  titles on TMDb. If either movies or TV shows have no direct matches, Cine-Nova
  looks for that type in the genres you saved. If no genre matches are available,
  it shows weekly trending picks labeled on the card. Favorites carry twice the weight of watchlist entries.
  The home page shows up to six picks, alternating movies and TV shows when both
  are available. Sign in and save a title to get started.

## Tech stack

- **Frontend:** HTML, CSS, JavaScript modules; optional Vite development server.
- **Backend:** Node.js and Express.
- **Authentication and database:** Firebase Authentication and Cloud Firestore.
- **Catalog data:** TMDb API.

## Getting started

Requirements: **Node.js 22+**, npm, and a TMDb read access token or API key.
Firebase is required for sign-in, saved collections, and community reviews.

### 1. Install dependencies

From the project root:

```sh
cd backend
npm ci
```

### 2. Configure the environment

Copy [backend/.env.example](backend/.env.example) to `backend/.env` if it does
not already exist. Set your TMDb credential:

```dotenv
PORT=5001
TMDB_READ_ACCESS_TOKEN=your_tmdb_read_access_token
```

You can use `TMDB_API_KEY` instead of a read access token.

For member features, fill in the `FIREBASE_*` values in the same file, enable the
authentication providers, and create the default Firestore database. Add your
Admin SDK credential as `backend/serviceAccountKey.json` or set
`GOOGLE_APPLICATION_CREDENTIALS`. Follow the
[Firebase setup guide](backend/docs/accounts.md#setup-and-startup) for provider
configuration and database rules/indexes.

Keep `.env` and service account credentials out of Git.

### 3. Start the app

Run from the project root (or from `backend`):

```sh
npm start
```

Open **[http://localhost:5001/app/](http://localhost:5001/app/)**.
The root URL (`/`) shows the API status. No separate frontend build is needed.
Stop the server with **Ctrl+C**.

## Development

Run these commands from `backend`:

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the server with automatic restart |
| `npm test` | Run the automated tests |

For the optional Vite workflow, React demo, build commands, or Docker setup, see
[frontend/README.md](frontend/README.md).

## Documentation

- [Accounts and Firebase setup](backend/docs/accounts.md)
- [Catalog, search, and recommendations](backend/docs/catalog.md)
- [Reviews and ratings](backend/docs/reviews.md)
- [Firestore data model](backend/docs/schema.md)

Movie and TV data is provided by TMDb. This product uses the TMDB API but is not
endorsed or certified by TMDB.
