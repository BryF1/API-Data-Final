const http = require('node:http');
const { readFileSync } = require('node:fs');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

// Paste your YouTube Data API key here for local use.
const localApiKey = 'AIzaSyD6MI6H8_gGYNzD0rGbtZIr2pR6GI3AS5I';
const apiKey = localApiKey.trim() || process.env.YOUTUBE_API_KEY?.trim();
const host = process.env.HOST || '127.0.0.1';
const port = Number(process.env.PORT || 3000);
const refreshInterval = 60 * 60 * 1000;
const rockstarChannelId = 'UC6VcWc1rAoWdBCM0JxrRQ3A';
const page = readFileSync(join(__dirname, 'index.html'));

// Add future Rockstar Games uploads here using the ID from their YouTube link.
const videos = [
  { id: '_yl5ELcmugI', title: 'Grand Theft Auto VI: Out Now' },
  { id: 'rz1B4B2yBZY', title: 'Grand Theft Auto VI Launch Trailer' },
  { id: 'tJbzMqJGH4k', title: 'Grand Theft Auto VI: An Extended Look' },
  { id: 'VQRLujxTm3c', title: 'Grand Theft Auto VI Trailer 2' },
  { id: 'QdBZY2fkU-0', title: 'Grand Theft Auto VI Trailer 1' },
];

let snapshot;
let pendingUpdate;

async function fetchYouTubeStats() {
  if (!apiKey) {
    throw new Error('Set localApiKey in server.js before building.');
  }

  const url = new URL('https://www.googleapis.com/youtube/v3/videos');
  url.search = new URLSearchParams({
    part: 'snippet,statistics,contentDetails',
    id: videos.map(({ id }) => id).join(','),
    key: apiKey,
  });

  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) }).catch(() => {
    throw new Error('The tracker could not reach YouTube. Check your internet connection and try again.');
  });
  if (!response.ok) {
    console.error(`YouTube Data API returned HTTP ${response.status}.`);
    if (response.status === 400 || response.status === 403) {
      throw new Error('YouTube rejected the request. Check the API key, API access, and quota in Google Cloud.');
    }
    throw new Error('YouTube could not provide video stats. Try again shortly.');
  }

  const { items } = await response.json();
  const officialUploads = new Map(items
    .filter(({ snippet }) => snippet.channelId === rockstarChannelId)
    .map((item) => [item.id, item]));

  return {
    mode: 'live',
    updatedAt: Date.now(),
    videos: videos.map((video) => {
      const item = officialUploads.get(video.id);
      if (!item) return { ...video, unavailable: true };

      const { snippet, statistics, contentDetails } = item;
      return {
        id: video.id,
        title: snippet.title,
        publishedAt: snippet.publishedAt,
        duration: contentDetails.duration,
        thumbnail: snippet.thumbnails.medium?.url,
        views: statistics.viewCount,
        likes: statistics.likeCount,
        comments: statistics.commentCount,
      };
    }),
  };
}

async function getStats() {
  if (!apiKey) {
    return {
      mode: 'demo',
      videos: videos.map((video, index) => ({
        ...video,
        thumbnail: `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`,
        views: String((index + 1) * 12_345_678),
        likes: String((index + 1) * 234_567),
        comments: String((index + 1) * 12_345),
      })),
    };
  }

  if (snapshot && Date.now() - snapshot.updatedAt < refreshInterval) return snapshot;

  // Requests arriving together share one refresh of all five videos.
  pendingUpdate ??= fetchYouTubeStats()
    .then((data) => {
      snapshot = data;
      return data;
    })
    .finally(() => { pendingUpdate = undefined; });
  return pendingUpdate;
}

function sendJson(response, status, data) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(data));
}

async function handleRequest(request, response) {
  if (request.method !== 'GET') {
    response.writeHead(405, { Allow: 'GET' }).end();
    return;
  }

  if (request.url === '/') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(page);
    return;
  }

  if (request.url === '/trailers.json' || request.url === '/api/trailers') {
    try {
      sendJson(response, 200, await getStats());
    } catch (error) {
      if (snapshot && Date.now() - snapshot.updatedAt < 24 * refreshInterval) {
        sendJson(response, 200, { ...snapshot, stale: true });
      } else {
        sendJson(response, 502, {
          error: error instanceof SyntaxError ? 'YouTube returned an unreadable response.' : error.message,
        });
      }
    }
    return;
  }

  response.writeHead(404).end('Page not found');
}

async function buildPages() {
  const data = await fetchYouTubeStats();
  const output = join(__dirname, 'dist');
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'index.html'), page);
  await writeFile(join(output, 'trailers.json'), JSON.stringify(data, null, 2) + '\n');
  console.log('GitHub Pages files are ready in dist.');
}

if (require.main === module && process.argv.includes('--build')) {
  buildPages().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
} else if (require.main === module) {
  http.createServer(handleRequest).listen(port, host, () => {
    console.log(`GTA VI Trailer Tracker · http://${host}:${port}`);
    if (!apiKey) console.log('Demo mode. Set localApiKey in server.js for live counts.');
  });
}

module.exports = { fetchYouTubeStats };
