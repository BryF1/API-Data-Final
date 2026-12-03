const http = require('node:http');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { mkdir, readFile, rename, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

// Paste your YouTube API key between the quotes for local builds. Keep this file local.
const localApiKey = 'AIzaSyD6MI6H8_gGYNzD0rGbtZIr2pR6GI3AS5I';
const apiKey = process.env.YOUTUBE_API_KEY?.trim() || localApiKey.trim();
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const hour = 60 * 60 * 1000;
const retention = 30 * 24 * hour;
const historyPath = process.env.YOUTUBE_HISTORY_FILE || join(__dirname, 'trailer-history.json');
const page = readFileSync(join(__dirname, 'index.html'), 'utf8');

const trailers = [
  { id: 'QdBZY2fkU-0', title: 'Trailer 1' },
  { id: 'rz1B4B2yBZY', title: 'Launch Trailer' },
];

let history;
let pendingUpdate;
let lastAttemptAt = 0;
let lastError;

function count(value) {
  return typeof value === 'string' && /^\d+$/.test(value) ? value : null;
}

async function fetchYouTubeStats() {
  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.search = new URLSearchParams({
    part: 'snippet,statistics',
    id: trailers.map(({ id }) => id).join(','),
    fields: 'items(id,snippet(title,publishedAt,thumbnails/medium/url),statistics(viewCount,commentCount,dislikeCount))',
    key: apiKey,
  });

  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => {
    throw new Error('Could not reach YouTube. Check the server’s internet connection.');
  });
  if (response.status === 400 || response.status === 403 || response.status === 429) {
    throw new Error('YouTube rejected the request. Check the API key, YouTube Data API v3 access, and quota.');
  }
  if (!response.ok) throw new Error('YouTube could not provide video statistics.');

  const data = await response.json().catch(() => null);
  if (!Array.isArray(data?.items)) throw new Error('YouTube returned an unreadable response.');
  const byId = new Map(data.items.map((item) => [item.id, item]));
  return {
    updatedAt: Date.now(),
    videos: trailers.map((trailer) => {
      const item = byId.get(trailer.id);
      if (!item) return { ...trailer, unavailable: true };
      return {
        ...trailer,
        title: item.snippet?.title || trailer.title,
        publishedAt: item.snippet?.publishedAt,
        thumbnail: item.snippet?.thumbnails?.medium?.url,
        views: count(item.statistics?.viewCount),
        comments: count(item.statistics?.commentCount),
        dislikes: count(item.statistics?.dislikeCount),
      };
    }),
  };
}

async function readHistory() {
  try {
    const saved = JSON.parse(await readFile(historyPath, 'utf8'));
    if (!Array.isArray(saved) || saved.some((entry) =>
      !Number.isFinite(entry?.updatedAt) || !Array.isArray(entry.videos))) {
      throw new Error('Invalid snapshot file');
    }
    return saved.sort((a, b) => a.updatedAt - b.updatedAt);
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw new Error('Could not read trailer-history.json. Check that it is readable and contains valid snapshots.');
  }
}

async function saveHistory(next) {
  const tempPath = historyPath + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(tempPath, JSON.stringify(next), { flag: 'wx' });
    await rename(tempPath, historyPath);
  } catch {
    throw new Error('Could not save snapshots. Check that the history folder is writable.');
  } finally {
    await rm(tempPath, { force: true }).catch(() => {});
  }
  history = next;
}

function utcDay(timestamp) {
  return new Date(timestamp).toISOString().slice(0, 10);
}

async function updateHistory() {
  history ??= await readHistory();
  const now = Date.now();
  const retained = history.filter(({ updatedAt }) => updatedAt > now - retention && updatedAt <= now);
  if (retained.length !== history.length) await saveHistory(retained);
  if (!apiKey) return;

  const latest = history.at(-1);
  if ((latest && now - latest.updatedAt < hour && utcDay(latest.updatedAt) === utcDay(now)) ||
      (lastError && now - lastAttemptAt < hour)) return;

  lastAttemptAt = now;
  try {
    const snapshot = await fetchYouTubeStats();
    const day = utcDay(snapshot.updatedAt);
    const next = history.filter(({ updatedAt }) =>
      updatedAt > snapshot.updatedAt - retention && utcDay(updatedAt) !== day);
    await saveHistory([...next, snapshot]);
    lastError = undefined;
  } catch (error) {
    lastError = error;
    console.error(error.message);
  }
}

async function getStats() {
  pendingUpdate ??= updateHistory().finally(() => { pendingUpdate = undefined; });
  await pendingUpdate;
  const latest = history.at(-1);
  if (!apiKey || !latest) {
    return {
      videos: trailers,
      history: [],
      retention,
      error: apiKey ? lastError?.message : 'Paste your YouTube API key into localApiKey in server.js to load statistics.',
    };
  }
  return {
    ...latest,
    ...(lastError && { warning: lastError.message }),
    history: history.map(({ updatedAt, videos }) => ({
      updatedAt,
      videos: videos.map(({ id, views, comments, dislikes }) => ({ id, views, comments, dislikes })),
    })),
    retention,
  };
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(data));
}

function pageWithData(data) {
  const tag = '<script id="tracker-data" type="application/json">';
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return page.replace(tag + '</script>', () => tag + json + '</script>');
}

async function handleRequest(request, response) {
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end();
    return;
  }
  const path = request.url.split('?')[0];
  if (path === '/' || path === '/index.html') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(pageWithData({ endpoint: '/api/trailers' }));
  } else if (path === '/trailers.json' || path === '/api/trailers') {
    try {
      const data = await getStats();
      sendJson(response, data.error ? (apiKey ? 502 : 503) : 200, data);
    } catch (error) {
      sendJson(response, 500, { videos: trailers, history: [], error: error.message });
    }
  } else {
    response.writeHead(404).end('Page not found');
  }
}

async function buildPages() {
  const data = await getStats();
  if (data.error || data.warning) throw new Error(data.error || data.warning);
  const output = join(__dirname, 'docs');
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'index.html'), pageWithData({ snapshot: data }));
  console.log('docs/index.html is ready for GitHub Pages. Rebuild to refresh the published snapshot.');
}

if (require.main === module && process.argv.includes('--build')) {
  buildPages().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
} else if (require.main === module) {
  http.createServer(handleRequest).listen(port, host, () => {
    console.log('GTA VI Trailer Comparison · http://' + host + ':' + port);
  });
  const collect = () => getStats().catch((error) => console.error(error.message));
  collect();
  setInterval(collect, hour).unref();
}
