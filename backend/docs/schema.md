# Firestore Data Model

Members live in Firebase Authentication. All private ownership comes from verified
Firebase tokens; only the Admin SDK accesses these records.

## userLibraries

Each member has four subcollections:

```text
userLibraries/{encodeURIComponent(uid)}/favorite_movie/{tmdbId}
userLibraries/{encodeURIComponent(uid)}/favorite_tv/{tmdbId}
userLibraries/{encodeURIComponent(uid)}/watchlist_movie/{tmdbId}
userLibraries/{encodeURIComponent(uid)}/watchlist_tv/{tmdbId}
```

The parent document need not contain fields. Each title document stores:

| Field | Type | Meaning |
| --- | --- | --- |
| item | object | Catalog snapshot: id, media_type, title/name, dates, poster/backdrop, overview, scores, genres |
| createdAt | number | Epoch milliseconds, preserved on duplicate saves |
| updatedAt | number | Epoch milliseconds of the last save |

A Firestore transaction preserves original creation time across concurrent additions.
Lists order by `createdAt` (with Firestore's implicit document ID tie-breaker), count
within the member's collection, and read 20 entries at a time. Automatic single-field
indexes suffice. Different users, media types, and list types never share documents.
Old `tmdbAccountConnections` documents are unused and left untouched.

## reviews (implemented, server only)
Doc ID: SHA-256 of `JSON.stringify([uid, mediaType, tmdbId])`.
One review/rating per member and title. See [reviews.md](reviews.md).

| Field | Type | Notes |
|---|---|---|
| userId | string | Auth uid of the author |
| userName | string | Stored copy for display |
| tmdbId | number | |
| mediaType | string | "movie" or "tv" |
| title | string | TMDb title/name at last save |
| posterPath | string or null | TMDb poster path at last save |
| rating | number | 1-10, increments of 0.5 |
| text | string | Up to 5000 Unicode code points; empty means rating only |
| createdAt | number | Epoch milliseconds; preserved on edit |
| updatedAt | number | Epoch milliseconds |

## reviewStats (implemented, server only)

Doc ID: `{mediaType}_{tmdbId}`.
Fields: `mediaType`, `tmdbId`, `count`, `ratingSum`, `updatedAt` (epoch milliseconds).
Updated atomically with its review. Average is `ratingSum / count`, or null when count is zero.
All direct browser reads/writes remain denied; public review data is exposed through the API.

## Common queries
- A user's favorites: `userLibraries/{encodedUid}/favorite_movie` or `favorite_tv`, ordered by `createdAt`
- Reviews for a title: `reviews where tmdbId == X and mediaType == Y`, ordered by `createdAt desc, documentId desc`
- A user's reviews: `reviews where userId == uid`, ordered by `createdAt desc, documentId desc`
- Composite indexes are provided in `backend/firestore.indexes.json`.
