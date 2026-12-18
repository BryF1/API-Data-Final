// This browser key is visible on GitHub Pages. Restrict it to the site and YouTube Data API v3.
const localApiKey = 'AIzaSyD6MI6H8_gGYNzD0rGbtZIr2pR6GI3AS5I';

const trailerData = (() => {
  const videos = [
    { id: 'QdBZY2fkU-0', title: 'Trailer 1' },
    { id: 'rz1B4B2yBZY', title: 'Launch Trailer' },
    { id: 'QkkoHAzjnUs', title: 'Grand Theft Auto V Trailer' },
    { id: 'gmA6MrX81z4', title: 'Red Dead Redemption 2 Trailer' },
    { id: 'M80K51DosFo', title: 'Grand Theft Auto IV Trailer 1' },
  ];

  function apiError(status, apiResponse) {
    const reason = apiResponse?.error?.details?.find((item) => item?.reason)?.reason;
    const code = apiResponse?.error?.errors?.[0]?.reason;
    if (reason === 'API_KEY_HTTP_REFERRER_BLOCKED' || code === 'refererBlocked') {
      return 'This site is blocked by the YouTube API key’s website restrictions.';
    }
    if (reason === 'API_KEY_INVALID' || code === 'keyInvalid') {
      return 'The YouTube API key is invalid. Check the key in server.js.';
    }
    if (reason === 'SERVICE_DISABLED' || reason === 'API_KEY_SERVICE_BLOCKED' || code === 'accessNotConfigured') {
      return 'Enable YouTube Data API v3 in Google Cloud and allow the key to use it.';
    }
    if (status === 429 || ['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded'].includes(code)) {
      return 'The YouTube API quota was reached. Try again later.';
    }
    if (status === 400 || status === 403) {
      return 'YouTube rejected the request. Check the key, allowed website, API access, and quota in Google Cloud.';
    }
    return 'YouTube could not provide video statistics. Try again shortly.';
  }

  async function getStats() {
    const key = localApiKey.trim();
    if (!key) throw new Error('Add your YouTube API key to server.js to load current totals.');
    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.search = new URLSearchParams({
      part: 'snippet,statistics',
      id: videos.map(({ id }) => id).join(','),
      fields: 'items(id,snippet(publishedAt),statistics(viewCount,commentCount,likeCount))',
    });

    const response = await fetch(url, {
      headers: { 'x-goog-api-key': key },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
      redirect: 'error',
    }).catch(() => {
      throw new Error('Could not reach YouTube. Check your connection and try again.');
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw new Error(apiError(response.status, data));
    if (!Array.isArray(data?.items)) throw new Error('YouTube returned an unreadable response.');

    const byId = new Map(data.items.map((item) => [item.id, item]));
    return {
      updatedAt: Date.now(),
      videos: videos.map((trailer) => {
        const item = byId.get(trailer.id);
        if (!item) return { ...trailer, unavailable: true };
        return {
          ...trailer,
          publishedAt: item.snippet?.publishedAt,
          views: item.statistics?.viewCount,
          comments: item.statistics?.commentCount,
          likes: item.statistics?.likeCount,
        };
      }),
    };
  }

  return { getStats };
})();
