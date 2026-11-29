// The six official UN languages, plus Japanese and Korean, for catalog metadata.
export const LANGUAGES = [
  ['en-US', 'English'], ['ko-KR', 'Korean'], ['ja-JP', 'Japanese'],
  ['ar-SA', 'Arabic'], ['zh-CN', 'Chinese'], ['fr-FR', 'French'],
  ['ru-RU', 'Russian'], ['es-ES', 'Spanish'],
];
export const normalizeLanguage = value => LANGUAGES.some(([code]) => code === value) ? value : 'en-US';
export function featuredCollection(window = 'week', type = 'movie') {
  return { path: type === 'tv' ? '/tv/trending' : '/movies/trending', params: { time_window: window === 'day' ? 'day' : 'week' },
    title: 'Trending worldwide.', description: type === 'tv' ? 'The TV shows everyone’s talking about, today and this week.' : 'The films everyone’s talking about, today and this week.' };
}
