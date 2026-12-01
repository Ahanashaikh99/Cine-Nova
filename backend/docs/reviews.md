# User Reviews and Ratings

Cine-Nova members can write reviews and ratings for movies and TV shows through
these APIs. They use Firebase Authentication and Firestore; linking a TMDb account
is not required. Reviews and ratings are stored in Cine-Nova's Firestore database.
They are not sent to the TMDb account's Rated Movies/TV lists and are separate from
TMDb's `vote_average`.

## Endpoints

Default address: `http://localhost:5001`.
`mediaType` is `movie` or `tv`; `tmdbId` is the TMDb title ID.

| Method | Path | Authentication | Purpose |
| --- | --- | --- | --- |
| PUT | `/api/reviews/:mediaType/:tmdbId/me` | Required | Create or fully replace my review/rating |
| GET | `/api/reviews/:mediaType/:tmdbId/me` | Required | Retrieve my review for this title |
| DELETE | `/api/reviews/:mediaType/:tmdbId/me` | Required | Delete my review/rating |
| GET | `/api/reviews/mine` | Required | List all my movie/TV reviews |
| GET | `/api/reviews/:mediaType/:tmdbId` | Public | List reviews/ratings for a title |
| GET | `/api/reviews/:mediaType/:tmdbId/summary` | Public | Get the rating count and average for a title |

Use `Authorization: Bearer <Firebase ID token>` for authentication. The author is
derived from the verified token. Callers cannot supply `uid`, `userId`, or an
author name. Update/delete routes also use `/me`, so there is no route accepting
another author's review ID for modification.

### Creating and editing

```http
PUT /api/reviews/movie/550/me
Authorization: Bearer FIREBASE_ID_TOKEN
Content-Type: application/json

{
  "rating": 8.5,
  "text": "The performances were memorable."
}
```

- `rating`: a JSON number from **1 to 10 in 0.5 increments**. The string `"8"` is rejected.
- `text`: optional, at most 5,000 Unicode code points. Omit it or send an empty
  string for a rating-only entry. Leading/trailing whitespace is trimmed; null is rejected.
- A member has one review/rating per movie or TV title. Movie ID 10 and TV ID 10
  are treated as different titles.
- Creation returns 201; replacement returns 200.
- PUT fully replaces the entry. `rating` is required on edits, and omitting `text`
  clears the previous review body.
- Before saving, the server checks that the title exists on TMDb and stores its
  title/name and poster path. Server-side TMDb app credentials are required, but
  the member does not need a linked TMDb account. A missing title or failed lookup
  prevents the write. Deleting and reading existing reviews do not depend on TMDb.

Example response:

```json
{
  "created": true,
  "review": {
    "id": "opaque-review-id",
    "userName": "Member",
    "mediaType": "movie",
    "tmdbId": 550,
    "title": "Fight Club",
    "posterPath": "/poster.jpg",
    "rating": 8.5,
    "text": "The performances were memorable.",
    "createdAt": "2026-11-28T12:00:00.000Z",
    "updatedAt": "2026-11-28T12:00:00.000Z"
  }
}
```

The display name comes from the verified Firebase token's `name`, with `Member`
as the fallback. Responses omit Firebase uids and email addresses. Review bodies
are plain text, not HTML. Render them using `textContent` or the frontend
framework's default text binding.

When no review exists, GET `/me` returns `{ "review": null }`. DELETE returns 204,
including when the member's review has already been deleted.

### Lists and pagination

Title lists and `/mine` accept `limit` (default 20, maximum 50) and `cursor`.
Results are ordered by creation time descending, with document ID as a secondary
sort for equal timestamps. Editing preserves the creation time, so it does not
move the review to the top of the list.

```json
{
  "results": [],
  "has_more": false,
  "next_cursor": null
}
```

Pass the returned `next_cursor` unchanged as the next request's `cursor` parameter.
A cursor is scoped to that title or member's list. Records may change between
requests; pagination does not freeze the entire list as a snapshot. If the row
referenced by the cursor is deleted, the stored sort values still allow the next
page to be retrieved.

### Average rating

```json
{
  "mediaType": "movie",
  "tmdbId": 550,
  "count": 2,
  "average_rating": 8.25,
  "rating_scale": 10
}
```

`count` is the number of participating members, including rating-only entries.
When there are no ratings, `count` is 0 and `average_rating` is null. The average
is rounded to two decimal places. Each review and its rating sum/count are created,
updated, or deleted in one Firestore transaction. Duplicate member requests and
transaction retries do not increase the count twice.

## Firestore setup

Reuse the Firebase authentication and Admin SDK configuration in the
[account setup guide](accounts.md). `backend/firestore.rules` denies direct browser
access; public reviews are also read through the server API.

The two composite indexes for efficient list queries are defined in
`backend/firestore.indexes.json`:

1. `reviews`: `mediaType ASC`, `tmdbId ASC`, `createdAt DESC`.
2. `reviews`: `userId ASC`, `createdAt DESC`.

Document IDs use the same descending index direction as the last sort field.
When using the Firebase CLI, deploy the configuration from `backend`:

```sh
firebase deploy --only firestore:rules,firestore:indexes --project YOUR_FIREBASE_PROJECT_ID
```

`firebase.json` references these rule and index files. When a composite index is
missing or building, the server falls back to an equality-only query scoped to the
same author or title using automatic indexes. It sorts those matches by creation
time and document ID, then applies the same cursor and page size. Existing reviews
remain visible, including records beyond the first page; no migration is needed.

The fallback reads all matching reviews on each request, so deploy the composite
indexes as review volume grows to avoid unnecessary reads and memory use. It never
reads unrelated users or titles to build a page. Other database errors remain
errors rather than being shown as an empty list. Creating indexes requires Firestore
index administration permissions; ordinary service-account data access may not suffice.

Review document IDs are SHA-256 hashes of the member/title combination. Aggregate
documents live at `reviewStats/{mediaType}_{tmdbId}`. If a project already contains
reviews with random IDs from the previous design, migrate those records to the
new IDs and build the aggregate documents before using this implementation.

## Verification

```sh
cd backend
npm test
```

Tests use a transactional storage double and local HTTP to verify creation,
replacement, deletion, duplicate requests, average updates, failed-commit rollback,
author isolation, input validation, and cursor pagination. Verify actual Firestore
indexes, IAM permissions, and transaction behavior in a configured environment.

- [Firestore transactions](https://firebase.google.com/docs/firestore/manage-data/transactions)
- [Cursor pagination](https://firebase.google.com/docs/firestore/query-data/query-cursors)
- [Firestore indexes](https://firebase.google.com/docs/firestore/query-data/indexing)
