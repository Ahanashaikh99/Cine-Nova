'use strict';
const express = require('express');
const tmdb = require('../tmdbClient');
const { HttpError } = require('../middleware/errorHandler');

function query(req, allowed) {
  if (Object.keys(req.query).some(key => !allowed.includes(key))) throw new HttpError(400, `Allowed query parameters: ${allowed.join(', ')}`);
  return req.query;
}
function createCatalogRouter(client = tmdb) {
  const router = express.Router();
  router.get('/people/search', async (req, res) => {
    const { query: text, page, language } = query(req, ['query', 'page', 'language']);
    res.json(await client.searchPeople(text, { page, language }));
  });
  router.get('/people/:id/credits', async (req, res) => {
    res.json(await client.getPersonCredits(req.params.id, query(req, ['language'])));
  });
  router.get('/people/:id', async (req, res) => {
    res.json(await client.getPersonDetails(req.params.id, query(req, ['language'])));
  });
  router.get('/tv/search', async (req, res) => {
    const { query: text, page, language, year, first_air_date_year, sort } = query(req, ['query', 'page', 'language', 'year', 'first_air_date_year', 'sort']);
    res.json(await client.searchTv(text, { page, language, year, firstAirDateYear: first_air_date_year, sort }));
  });
  router.get('/trending/all', async (req, res) => {
    const { time_window = 'day', page, language } = query(req, ['time_window', 'page', 'language']);
    res.json(await client.getTrendingAll(time_window, { page, language }));
  });
  // Named TV collections must precede /tv/:id.
  router.get('/tv/trending', async (req, res) => {
    const { time_window = 'day', page, language } = query(req, ['time_window', 'page', 'language']);
    res.json(await client.getTrendingTv(time_window, { page, language }));
  });
  router.get('/tv/now-playing', async (req, res) => res.json(await client.getNowPlayingTv(query(req, ['page', 'language']))));
  router.get('/tv/upcoming', async (req, res) => res.json(await client.getUpcomingTv(query(req, ['page', 'language']))));
  router.get('/tv/:id/reviews', async (req, res) => res.json(await client.getTvReviews(req.params.id, query(req, ['page', 'language', 'limit']))));
  router.get('/tv/:id/recommendations', async (req, res) => res.json(await client.getTvRecommendations(req.params.id, query(req, ['page', 'language']))));
  router.get('/tv/:id/similar', async (req, res) => res.json(await client.getSimilarTv(req.params.id, query(req, ['page', 'language']))));
  router.get('/tv/:id', async (req, res) => res.json(await client.getTvDetails(req.params.id, query(req, ['language']))));
  // Named routes precede /movies/:id so "upcoming" is never treated as an ID.
  router.get('/movies/trending', async (req, res) => {
    const { time_window = 'day', page, language } = query(req, ['time_window', 'page', 'language']);
    res.json(await client.getTrendingMovies(time_window, { page, language }));
  });
  router.get('/movies/popular', async (req, res) => res.json(await client.getRegionalPopularMovies(query(req, ['page', 'language', 'region']))));
  router.get('/movies/now-playing', async (req, res) => res.json(await client.getNowPlayingMovies(query(req, ['page', 'language', 'region']))));
  router.get('/movies/upcoming', async (req, res) => res.json(await client.getUpcomingMovies(query(req, ['page', 'language', 'region']))));
  router.get('/movies/:id/reviews', async (req, res) => res.json(await client.getMovieReviews(req.params.id, query(req, ['page', 'language', 'limit']))));
  router.get('/movies/:id/similar', async (req, res) => res.json(await client.getSimilarMovies(req.params.id, query(req, ['page', 'language']))));
  router.get('/movies/:id/recommendations', async (req, res) => res.json(await client.getMovieRecommendations(req.params.id, query(req, ['page', 'language']))));
  router.get('/movies/:id', async (req, res) => res.json(await client.getMovieDetails(req.params.id, query(req, ['language']))));
  return router;
}
module.exports = { createCatalogRouter };
