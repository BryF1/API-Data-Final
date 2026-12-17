const trailerData = (() => {
  const videos = [
    { id: 'QdBZY2fkU-0', title: 'Trailer 1' },
    { id: 'rz1B4B2yBZY', title: 'Launch Trailer' },
    { id: 'QkkoHAzjnUs', title: 'Grand Theft Auto V Trailer' },
    { id: 'gmA6MrX81z4', title: 'Red Dead Redemption 2 Trailer' },
  ];
  const retention = 30 * 24 * 60 * 60 * 1000;

  function retainDailySnapshots(snapshots) {
    const now = Date.now();
    const byDay = new Map();
    for (const snapshot of snapshots) {
      const time = snapshot?.updatedAt;
      if (!Number.isFinite(time) || time <= now - retention || time > now ||
          !Array.isArray(snapshot.videos) || !snapshot.videos.every((video) => video?.id)) continue;
      const day = new Date(time).toISOString().slice(0, 10);
      if ((byDay.get(day)?.updatedAt ?? 0) <= time) byDay.set(day, snapshot);
    }
    return [...byDay.values()].sort((a, b) => a.updatedAt - b.updatedAt);
  }

  function readBrowserHistory() {
    const storageKey = 'gta-vi-trailer-comparison:v1:' + location.pathname.replace(/index\.html$/, '');
    try {
      const raw = JSON.parse(localStorage.getItem(storageKey));
      if (!Array.isArray(raw)) return [];
      const retained = retainDailySnapshots(raw);
      if (retained.length !== raw.length) localStorage.setItem(storageKey, JSON.stringify(retained));
      return retained;
    } catch {
      return [];
    }
  }

  function apiError(status, apiResponse) {
    const reason = apiResponse?.error?.details?.find((item) => item?.reason)?.reason;
    const code = apiResponse?.error?.errors?.[0]?.reason;
    if (reason === 'API_KEY_HTTP_REFERRER_BLOCKED' || code === 'refererBlocked') {
      return 'The API key has a website referrer restriction. Use a key that allows requests from GitHub Actions.';
    }
    if (reason === 'API_KEY_INVALID' || code === 'keyInvalid') {
      return 'The YouTube API key is invalid. Check the YOUTUBE_API_KEY repository secret.';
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

  async function fetchSnapshot(key) {
    const url = new URL('https://www.googleapis.com/youtube/v3/videos');
    url.search = new URLSearchParams({
      part: 'snippet,statistics',
      id: videos.map(({ id }) => id).join(','),
      fields: 'items(id,snippet(title,publishedAt,thumbnails/medium/url),statistics(viewCount,commentCount,likeCount))',
    });

    const response = await fetch(url, {
      headers: { 'x-goog-api-key': key },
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
          title: item.snippet?.title || trailer.title,
          publishedAt: item.snippet?.publishedAt,
          thumbnail: item.snippet?.thumbnails?.medium?.url,
          views: item.statistics?.viewCount,
          comments: item.statistics?.commentCount,
          likes: item.statistics?.likeCount,
        };
      }),
    };
  }

  function getStats({ capture = false } = {}) {
    const published = globalThis.sharedTrailerSnapshots;
    const shared = retainDailySnapshots(Array.isArray(published) ? published : []);
    const snapshots = capture ? retainDailySnapshots([...shared, ...readBrowserHistory()]) : shared;
    const latest = snapshots.at(-1);
    return {
      ...latest,
      videos: videos.map(trailer => latest?.videos.find(video => video.id === trailer.id) ?? trailer),
      history: snapshots, retention,
    };
  }

  function exportSnapshots(snapshots) {
    const clean = retainDailySnapshots(snapshots).map(({ updatedAt, videos: entries }) => ({
      updatedAt,
      videos: videos.flatMap(({ id }) => {
        const entry = entries.find(video => video.id === id);
        if (!entry) return [];
        const { publishedAt, views, comments, likes } = entry;
        return [{ id, publishedAt, views, comments, likes }];
      }),
    }));
    return 'globalThis.sharedTrailerSnapshots = ' + JSON.stringify(clean, null, 2) + ';\n';
  }

  return { getStats, exportSnapshots, fetchSnapshot };
})();

if (typeof module !== 'undefined') module.exports = trailerData;
