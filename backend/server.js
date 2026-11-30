require("dotenv").config();
const express = require("express");
const cors = require("cors");
const path = require('node:path');
const { webContentSecurityPolicy } = require('./config/firebaseWeb');

// Firebase Database (Simran - Task 3)
const { getFirebase } = require("./config/firebase");
const { createAuthRouter } = require('./routes/auth');
const { createAccountRouter } = require('./routes/account');
const { createCatalogRouter } = require('./routes/catalog');
const { createReviewsRouter } = require('./routes/reviews');
const { createCommunityRouter } = require('./routes/community');
const favoritesRouter = require("./routes/favorites"); // Simran (Favorites list)

// Routes
const searchRouter = require("./routes/search");      // Vritika (Task 4)
const discoverRouter = require("./routes/discover");  // Suzuki (Task 4/5)
const genresRouter = require("./routes/genres");      // Suzuki (Task 4/5)

// Error Handlers (Suzuki)
const { notFound, errorHandler } = require("./middleware/errorHandler");

const app = express();
app.use(cors());
app.use(express.json());

// Serve the local web app from the same origin as its API.
app.use('/app', express.static(path.resolve(__dirname, '../frontend'), {
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Content-Security-Policy', webContentSecurityPolicy());
  },
}));

// Root welcome route
app.get("/", (req, res) => {
  res.json({
    name: "Cine-Nova API",
    status: "online",
    web: '/app/',
    endpoints: {
      health: "/api/health",
      search: "/api/search?query=avatar&page=1",
      discover: "/api/discover?genre=28&year=2023",
      genres: "/api/genres",
      favorites: "/api/favorites (requires sign-in)",
      auth: "/api/auth",
      account: "/api/account",
      people: '/api/people/search?query=Tom%20Hanks',
      tv: '/api/tv/search?query=Dark',
      trending: '/api/movies/trending?time_window=week',
      regional_popular: '/api/movies/popular?region=KR',
      now_playing: '/api/movies/now-playing?region=KR',
      upcoming: '/api/movies/upcoming?region=KR',
      recommendations: '/api/account/recommendations',
      reviews: '/api/reviews/movie/550',
    },
  });
});

// Health check (Simran's Firestore connectivity check)
app.get("/api/health", async (req, res) => {
  try {
    await getFirebase().db.collection("_health").limit(1).get();
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  } catch (err) {
    res.status(503).json({ status: "error", message: 'Firestore is unavailable or not configured' });
  }
});

// Mount all feature routes
app.use("/api/search", searchRouter);
app.use("/api/discover", discoverRouter);
app.use("/api/genres", genresRouter);
app.use('/api/auth', createAuthRouter());
app.use('/api/account', createAccountRouter());
app.use('/api/reviews', createReviewsRouter());
app.use("/api/favorites", favoritesRouter);
app.use("/api/community", createCommunityRouter());
app.use('/api', createCatalogRouter());

// 404 & Central Error Handling Middleware
app.use(notFound);
app.use(errorHandler);

// Port setup (default to 5001 to avoid macOS AirPlay port 5000 collision)
const PORT = process.env.PORT || 5001;

if (require.main === module) {
  app.listen(PORT, () => console.log(`Cine-Nova server running on http://localhost:${PORT}`));
}

module.exports = app;
