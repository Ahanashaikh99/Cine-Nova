export const LANGUAGES = [
  ['en-US', 'English'], ['ko-KR', 'Korean'], ['ja-JP', 'Japanese'],
  ['ar-SA', 'Arabic'], ['zh-CN', 'Chinese'], ['fr-FR', 'French'],
  ['ru-RU', 'Russian'], ['es-ES', 'Spanish'], ['hi-IN', 'Hindi'],
];
export const normalizeLanguage = value => LANGUAGES.some(([code]) => code === value) ? value : 'en-US';
export function featuredCollection(window = 'week', type = 'movie') {
  const path = type === 'all' ? '/trending/all' : type === 'tv' ? '/tv/trending' : '/movies/trending';
  const description = type === 'all' ? 'Movies and TV shows everyone’s talking about, today and this week.'
    : type === 'tv' ? 'The TV shows everyone’s talking about, today and this week.' : 'The films everyone’s talking about, today and this week.';
  return { path, params: { time_window: window === 'day' ? 'day' : 'week' }, title: 'Trending worldwide.', description };
}
