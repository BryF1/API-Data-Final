const { cp, mkdir, readFile, writeFile } = require('node:fs/promises');
const { join, resolve } = require('node:path');
const { exportSnapshots, fetchSnapshot } = require('../server.js');

const project = resolve(__dirname, '..');
const output = join(project, 'dist');

function parseSnapshots(source) {
  const assignment = /^\s*(?:\/\/[^\r\n]*(?:\r?\n|$)\s*)*globalThis\.sharedTrailerSnapshots\s*=\s*(\[[\s\S]*\])\s*;\s*$/.exec(source);
  if (!assignment) throw new Error('The prior snapshots.js did not contain an exported snapshot list.');
  return JSON.parse(assignment[1]);
}

async function readPublishedSnapshots(siteUrl) {
  const url = new URL('snapshots.js', siteUrl.replace(/\/?$/, '/'));
  url.searchParams.set('refresh', String(Date.now()));
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error('Could not read the published snapshot file (HTTP ' + response.status + ').');
  return parseSnapshots(await response.text());
}

async function publish() {
  const key = process.env.YOUTUBE_API_KEY?.trim();
  if (!key) throw new Error('Set the GitHub Actions repository secret YOUTUBE_API_KEY.');
  const siteUrl = process.env.PAGES_URL?.trim();
  if (!siteUrl) throw new Error('GitHub Pages did not supply a site URL.');

  const [published, seed, snapshot] = await Promise.all([
    readPublishedSnapshots(siteUrl),
    readFile(join(project, 'snapshots.js'), 'utf8').then(parseSnapshots),
    fetchSnapshot(key),
  ]);
  if (snapshot.videos.some(video => typeof video.views !== 'string')) {
    throw new Error('YouTube did not return views for all four videos. The previous deployment remains available.');
  }

  await mkdir(output, { recursive: true });
  await Promise.all([
    writeFile(join(output, 'snapshots.js'), exportSnapshots([...seed, ...published, snapshot])),
    cp(join(project, 'index.html'), join(output, 'index.html')),
    cp(join(project, 'server.js'), join(output, 'server.js')),
    cp(join(project, 'assets'), join(output, 'assets'), { recursive: true }),
  ]);
  console.log('Built GitHub Pages with the refreshed snapshots.');
}

publish().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
