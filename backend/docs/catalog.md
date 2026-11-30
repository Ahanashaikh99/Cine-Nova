# Catalog, Search, Sorting, and Personalized Recommendations

These APIs are registered in the main server, `backend/server.js`. The default
address is `http://localhost:5001`. Public lookups require server-side TMDb app
credentials. Personalized recommendations additionally require Cine-Nova login
and Firestore for member-owned collections. See the [account setup guide](accounts.md).

## Public lookup endpoints

| Feature | GET path | Client method |
| --- | --- | --- |
| Actor/person search | `/api/people/search?query=Tom%20Hanks` | `searchPeople(query, options)` |
| Person details | `/api/people/192` | `getPersonDetails(id, options)` |
| Movie/TV acting and crew credits | `/api/people/192/credits` | `getPersonCredits(id, options)` |
| TV search | `/api/tv/search?query=Dark` | `searchTv(query, options)` |
| TV details | `/api/tv/70523` | `getTvDetails(id, options)` |
| Similar TV shows | `/api/tv/70523/similar` | `getSimilarTv(id, options)` |
| TV recommendations | `/api/tv/70523/recommendations` | `getTvRecommendations(id, options)` |
| Daily trending movies | `/api/movies/trending?time_window=day` | `getTrendingMovies('day', options)` |
| Weekly trending movies | `/api/movies/trending?time_window=week` | `getTrendingMovies('week', options)` |
| Popular regional releases | `/api/movies/popular?region=KR` | `getRegionalPopularMovies(options)` |
| Now playing | `/api/movies/now-playing?region=KR` | `getNowPlayingMovies(options)` |
| Upcoming movies | `/api/movies/upcoming?region=KR` | `getUpcomingMovies(options)` |
| Movies similar to a given title | `/api/movies/550/similar` | `getSimilarMovies(id, options)` |
| Recommendations for a given title | `/api/movies/550/recommendations` | `getMovieRecommendations(id, options)` |
| Movie details | `/api/movies/550` | Existing `getMovieDetails(id, options)` |
| TMDb movie reviews | `/api/movies/550/reviews` | `getMovieReviews(id, options)` |
| TMDb TV reviews | `/api/tv/1399/reviews` | `getTvReviews(id, options)` |

These methods are available through both `require('./tmdbClient')` and
`createTmdbClient()`. The movie details route exposes the existing internal
method through the main server.

### Regional popularity and worldwide trending

TMDb's Trending endpoint supplies worldwide day/week rankings and does not accept a
region filter. The web app always uses it for its trending feed; language only affects metadata.

The optional API endpoint `/api/movies/popular` queries `/discover/movie` with `region`,
`sort_by=popularity.desc`, `release_date.lte=<current UTC date>`, and release types
`2|3|4|5|6` (limited/theatrical, digital, physical, TV). Adult and video entries are
excluded. The date and release-type filters require a matching release in the
selected market. This is a regional selection ranked by global popularity, not a
ranking of that country's audience activity. Titles can overlap across countries.

The regional endpoint remains available to API callers but is not used by the web UI.
The response includes `region` and `ranking: "regional_releases_by_popularity"`.
Language, region, page, and release cutoff are included in the upstream request and
cache key. No client-side shuffling or fabricated country rankings are used.

Official references: [Trending](https://developer.themoviedb.org/reference/trending-movies),
[region behavior](https://developer.themoviedb.org/docs/region-support), and
[Discover filters](https://developer.themoviedb.org/reference/discover-movie).

### TV browsing

The Movies and TV shows menus both open a collection browser with Trending,
Now playing, Coming soon, and Categories tabs. TV browsing uses `#/browse?type=tv`;
the media type is retained through period changes, filters, and pagination.

| Collection | API | TMDb source |
| --- | --- | --- |
| Trending | `/api/tv/trending?time_window=week` | `/trending/tv/{day\|week}` |
| Now playing | `/api/tv/now-playing` | `/tv/on_the_air`, shows airing in the next seven days |
| Coming soon | `/api/tv/upcoming` | `/discover/tv`, series premieres from tomorrow (UTC), earliest first |
| Categories | `/api/discover?type=tv` | `/discover/tv`, genre/year/rating/sort filters |
| TV genres | `/api/genres?type=tv` | `/genre/tv/list` |

Coming soon lists new series with known future premiere dates; it does not list
new seasons of existing series. TV category `year` filters the series premiere
year and `sort=release_date` maps to `first_air_date`. TV collections accept
`page` and `language`; the trending collection also accepts `time_window`.

References: [TV trending](https://developer.themoviedb.org/reference/trending-tv),
[on the air](https://developer.themoviedb.org/reference/tv-series-on-the-air-list),
[TV discovery](https://developer.themoviedb.org/reference/discover-tv), and
[TV genres](https://developer.themoviedb.org/reference/genre-tv-list).

### Common options and responses

Review lists accept `page`, `language`, and `limit` (10 or 20, default 20) and use the
public TMDb cache. They return
`{id, source, page, page_size, total_pages, total_results, language, requested_language, fallback_language, results}`.
With `limit=10`, each TMDb page is split into two batches using the same cached
upstream response. Totals describe the requested batch size. The maximum page is
1000 with a limit of 10, or 500 with a limit of 20, covering the same upstream range.
Review items contain `id`, `author`, plain-text `content`, nullable `rating` (0–10),
nullable ISO dates, and a canonical TMDb review URL. If a requested language has
no reviews (`total_results === 0`), English is fetched for the same page. Empty
pages beyond a nonempty list do not trigger a language fallback. Pagination can
continue using the returned `language`. These are read-only public reviews;
they are not stored in Firestore or included in a member's My reviews list.

Top rated (`/api/discover?sort=vote_average`) sends `vote_count.gte=30` to TMDb,
including when combined with genre, year, or minimum-rating filters. The threshold
counts ratings, not written reviews. Filtering happens upstream before pagination,
so totals and 20/40/60-item pages use the same eligible set. Other sort orders retain
the existing 50-vote requirement when a minimum-rating filter is specified.

References: [Movie reviews](https://developer.themoviedb.org/reference/movie-reviews),
[TV reviews](https://developer.themoviedb.org/reference/tv-series-reviews), and
[Discover movies](https://developer.themoviedb.org/reference/discover-movie).

- `language`: defaults to `en-US`; for example, `ko-KR`.
- `page`: search/movie lists only; defaults to 1, with a range of 1-500.
  Details and person credits do not accept pagination options.
- `query`: search text containing 1-500 characters after trimming whitespace.
- `region`: popular regional releases, now-playing, and upcoming; a two-letter uppercase country code such
  as `KR` or `US`. Required for popular regional releases; otherwise TMDb defaults apply when omitted. `language=ko-KR` alone does
  not select the Korean release schedule.
- `time_window`: trending only; `day` or `week`, default `day`.
- TV search `year`: matches first-air and episode-air years.
- TV search `first_air_date_year`: matches only the show's first-air year.
  Both year options accept 1000-9999. Direct client calls use `firstAirDateYear`.
- Invalid IDs, repeated numeric query parameters, and unsupported options return 400.

List responses use `{page, total_pages, total_results, results}`. Items explicitly
classified as adult content by TMDb are filtered out. Pagination totals retain
upstream metadata, so a filtered page may contain fewer items than that metadata
suggests. Now-playing/upcoming responses also preserve TMDb's
`dates: {minimum, maximum}` when present.

Movie results use `title`/`release_date`; TV results use `name`/`first_air_date`.
Both provide `poster_path` and a complete `poster_url`, or null when no image is
available. Public requests reuse the existing five-minute cache, concurrent
request sharing, and ten-second timeout. Different languages, regions, pages,
and daily/weekly windows use separate cache entries.

### Person and TV details

Person search uses TMDb's People endpoint and may return directors or crew members
as well as actors. Use `known_for_department` to identify their primary field.
Search results include `known_for` titles. Details include biography, birthday,
place of birth, and alternate names.

Person credits return `{id, cast, crew}`. `media_type` distinguishes movies from
TV shows. `cast` includes the `character`; `crew` includes `department` and `job`.
TV credits also retain `episode_count`. Credits for multiple roles in one title
are not merged, so the same title ID can appear more than once.

TV details include seasons, season/episode counts, production status, creators,
networks, cast, and YouTube trailers. Appending `credits,videos` retrieves them in
one TMDb request. Official trailers take priority; if no trailers are available,
the response contains `trailers: []` and `trailer: null`. Dedicated season and
episode detail endpoints are outside this implementation.

## Movie and TV recommendations from my favorites and watchlist

```http
GET /api/account/recommendations?source=all&language=ko-KR&page=1&page_size=20
Authorization: Bearer FIREBASE_ID_TOKEN
```

| Parameter | Default | Meaning |
| --- | --- | --- |
| `source` | `all` | Choose `all`, `favorites`, or `watchlist` as the seed source |
| `language` | `en-US` | Language of movie and TV metadata |
| `page` | 1 | Page within the generated candidate list, 1-500 |
| `page_size` | 20 | Results per page, 1-50 |

The server verifies the Firebase token and reads that member's Cine-Nova favorites
and watchlist from Firestore. Callers cannot choose another member with `uid`,
`account_id`, or `session_id`. No TMDb user session is required. A missing or invalid
Cine-Nova login returns 401.

### Recommendation algorithm

1. Read movie favorites, TV favorites, movie watchlist, and TV watchlist, newest
   additions first. All four lists contribute to saved-title exclusions.
2. Read at most five pages from each list and choose up to ten seed titles across
   the selected sources. Alternate sources and media types during selection.
3. Fetch the first page of both TMDb Recommendations and Similar for each seed,
   using the movie or TV endpoints according to its media type.
   Run at most four related-title requests concurrently, up to 20 related-title
   calls in total. Source lists are read from Firestore.
4. Exclude saved titles and deduplicate candidates by **media type and ID**.
   A movie and a TV show with the same numeric ID remain separate titles.
5. Give more weight to candidates supported by multiple seeds, and weight
   favorites more strongly than watchlist entries. For a zero-based result `rank`,
   accumulate `sourceWeight * relationWeight / (60 + rank + 1)`.
   Favorite signals have weight 2 and watchlist signals have weight 1.
   Recommendation relations have weight 1 and similar relations have weight 0.5.
   With `source=watchlist`, every seed has source weight 1 even if also favorited.
6. If a media type has no remaining candidates and the member has a seed title,
   search that catalog for the three strongest matching genres across the seeds.
   Shared genres such as Drama use the same ID. For example, a science fiction
   movie maps to the TV category Sci-Fi & Fantasy. Rank discoveries by genre
   weight and their position in TMDb's popularity results.
7. If genre discovery yields no unseen matches, use that type's weekly trending
   feed. The card identifies it as a trending pick. These two steps use at most
   one Discover and one Trending request per missing type.
8. Alternate the ranked movie and TV lists before pagination. If one list runs
   out, continue with the other.

The algorithm combines TMDb related-title results and exposes its reasoning; it
does not train a separate model. `total_results` and `total_pages` describe the
candidates collected for this request. Each page request reads the current saved
lists again, so changes to those lists or upstream results can change ordering
between page requests.

### Response metadata and limits

Each result retains its movie or TV summary, including `media_type`. Movie titles
use `title` and `release_date`; TV titles use `name` and `first_air_date`.
Recommendation scores and reasons are added to both:

```json
{
  "id": 100,
  "media_type": "movie",
  "title": "Recommended movie",
  "recommendation_score": 0.04918033,
  "reasons": [
    {
      "id": 550,
      "media_type": "movie",
      "title": "Seed movie",
      "sources": ["favorites"],
      "relations": ["recommendation", "similar"]
    }
  ]
}
```

- `based_on`: selected seed titles, their media types, and source lists. The seed's
  display name is always in `title`, including TV seeds, for consistent attribution.
- `reason: "EMPTY_SOURCE"`: the selected sources have no saved titles, so results
  are empty. Trending titles are not substituted as personalized recommendations.
- `reason: "NO_MATCHES"`: seeds exist, but no candidates remain after exclusions.
- Genre matches have a `genre` relation to their saved title. Weekly picks have
  `recommendation_basis: "trending"` and an empty `reasons` array.
- `partial`: true if a saved list exceeds the read limit or a catalog request fails.
- `library`: pages read, page counts, and `truncated` status for each saved list.
  `favorites` and `watchlist` describe movie lists; `tv_favorites` and `tv_watchlist`
  describe TV lists.
- `exclusions_complete`: true if all four saved lists were fully read. If any exceeds
  five pages, it is false; **titles saved on unread pages may appear in recommendations**.
- `failed_requests`: number of failed related-title, Discover, and Trending requests.
  Available results are returned on partial failure. If all related-title requests
  fail and no fallback yields results, or a source list cannot be read, the endpoint returns an error.

Personalized responses use `Cache-Control: no-store` and are never stored in the
shared cache. Public TMDb responses reuse the catalog cache.
The home page requests up to six results; My library supports the existing
20/40/60-item pagination. Saving a movie or TV show on the home page refreshes For you.

## Verification and official documentation

Run `cd backend && npm test` to check mocked upstream responses and real local HTTP
routes. Live TMDb/Firebase verification requires separately configured credentials.

- [Person search](https://developer.themoviedb.org/reference/search-person), [person details](https://developer.themoviedb.org/reference/person-details), [combined credits](https://developer.themoviedb.org/reference/person-combined-credits)
- [TV search](https://developer.themoviedb.org/reference/search-tv), [TV details](https://developer.themoviedb.org/reference/tv-series-details)
- [Trending](https://developer.themoviedb.org/reference/trending-movies), [now playing](https://developer.themoviedb.org/reference/movie-now-playing-list), [upcoming](https://developer.themoviedb.org/reference/movie-upcoming-list)
- [Recommendations](https://developer.themoviedb.org/reference/movie-recommendations), [similar movies](https://developer.themoviedb.org/reference/movie-similar)
- [TV recommendations](https://developer.themoviedb.org/reference/tv-series-recommendations), [similar TV shows](https://developer.themoviedb.org/reference/tv-series-similar)

## Keyword search

The search icon opens `#/search` with **Keywords** selected by default. Movies,
TV shows and People remain explicit search tabs. Keyword results combine movies
and TV shows and keep their media type in detail links and save actions.

`GET /api/search/keywords?query=뉴욕&page=1&language=ko-KR` accepts the same
1–500-character query, page range 1–500, and metadata language format as the
catalog client. It combines:

- TMDb keyword-name lookup followed by movie/TV discovery with `with_keywords`
  (OR across matching keyword IDs), so setting/theme matches need not contain the
  query in their title or description.
- Literal, case-insensitive substring matches in descriptions collected by this
  server from public catalog lists/details. Unicode is normalized with NFKC.
- Movie/TV title searches, including TMDb's alternate-title matches.

`config/searchAliases.json` defines explicit bilingual synonyms, including
`뉴욕`, `New York`, `New York City`, and `NYC`. This is a small editable vocabulary,
not general-purpose translation. Queries outside it are still searched literally;
English terms can improve TMDb keyword-name coverage.

### Coverage and limits

TMDb has no full-catalog overview-text search endpoint. Description matching uses
an in-memory index of up to 20,000 localized public movie/TV records, populated as
catalog responses arrive. Fresh servers seed the first two popular discovery pages
for movies and TV in the selected language (also Korean for Korean queries).
Private account responses and reviews are never indexed. Restarting the server or
clearing the client cache resets this index; it is not a complete or persistent
copy of TMDb. The UI explicitly describes this limited description coverage.

Keyword-name lookup reads at most two pages per query/alias; title and tagged
movie/TV sources read at most five pages each. `truncated: true` reports an upstream
source beyond these bounds; `partial: true` also reports source errors, with a
visible UI notice. If every upstream source fails, the request returns an error
instead of pretending that no matches exist. Totals count the actual collected,
deduplicated results, not the full upstream catalog.

Results deduplicate by `(media_type, id)` and rank tag matches before description
matches, then title-only matches; vote counts and media type/ID break ties.
Each result has `match_reasons` (`keyword`, `overview`, `title`); description matches
also include the original `matched_overview`. The UI escapes this text and exposes
it under “Matching description”. Adult-marked results are excluded.

Per-query/language snapshots last five minutes (up to 100 cached queries) and
share concurrent work. All 20-item API pages slice the same snapshot, so frontend
20/40/60-item pagination does not shuffle results while the catalog index grows.
After snapshot expiry or server restart, source updates can change the ordering.

References: [keyword search](https://developer.themoviedb.org/reference/search-keyword),
[movie discovery](https://developer.themoviedb.org/reference/discover-movie),
[TV discovery](https://developer.themoviedb.org/reference/discover-tv).

### Search sorting

Keywords, Movies, and TV shows search results offer these `sort` values:

| API value | UI label | Order |
| --- | --- | --- |
| `relevance` (default) | Most relevant | Existing keyword relevance or upstream title-search order |
| `vote_average` | Top rated | Titles with at least 30 ratings first, then average rating descending within each group |
| `popularity` | Most popular | TMDb `popularity` descending |

Top rated keeps titles with fewer than 30 ratings after all titles with 30 or more;
it does not remove them. Within each group, average rating descends, with vote
count breaking rating ties. Unrated titles and missing metrics sort last within
their group; remaining ties retain relevance order. People search does not
have content rating controls. Selecting a sort resets the display page to 1;
content-tab links, search submission, page size changes and pagination retain it.
Unknown/repeated sort values are rejected with 400.

Sorting happens before pagination. Keyword sorting reuses the same five-minute
candidate snapshot, preserving its existing coverage limits. Movie/TV title
search has no upstream sort option, so rating/popularity sorting collects all
accessible search pages (up to TMDb's 500-page / 10,000-result limit) with at most
four concurrent page requests. It deduplicates and sorts the combined result set,
then returns 20-item API pages. Failed constituent pages fail the sorted request;
results beyond the API limit trigger a visible truncation notice. Broad title
queries can take longer on their first sorted request, so the web client allows
up to two minutes for sorted searches.

Title snapshots are shared across rating/popularity sorts and cached for five
minutes (up to 20 query/language/year combinations). Default relevance keeps the
original upstream search and pagination behavior. Cache clearing invalidates
these snapshots along with the raw TMDb cache. The public normalized catalog
responses now retain `popularity` as well as ratings for consistent sorting.
