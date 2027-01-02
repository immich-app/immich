import assert from 'node:assert/strict';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { test } from 'node:test';

const articles = globSync('*/**/index.html', { cwd: 'build' });
const read = (path) => readFileSync('build/' + path, 'utf8');

test('the agent index links to a Markdown copy of each article', () => {
  const index = read('llms.txt');
  const links = [...index.matchAll(/\]\((https:\/\/[^)]+\/index\.md)\)/g)].map(([, url]) =>
    new URL(url).pathname.slice(1),
  );
  const pages = articles.map((file) => file.replace(/\.html$/, '.md'));
  assert.deepEqual(links.sort(), pages.sort());
  for (const path of links) {
    const markdown = read(path);
    assert.match(markdown, /github.com\/immich-app\/immich\/blob\/.+?\/docs\/docs\//, path);
    assert.doesNotMatch(markdown, /^(?:import .+ from |\s*:::|\s*<\w+ \/>)/m, path);
  }
});

test('agent copies include shared setup steps and separate the restore commands by platform', () => {
  const quickStart = read('overview/quick-start/index.md');
  assert.match(quickStart, /IMMICH_VERSION=v[0-9]+/);
  assert.match(quickStart, /docker compose up -d/);
  assert.match(quickStart, /\*\*Danger\*\*[^]*manual backups/);
  const restore = read('administration/backup-and-restore/index.md');
  assert.match(
    restore,
    /Linux system[^]*rm -rf DB_DATA_LOCATION[^]*Windows system \(PowerShell\)[^]*Remove-Item -Recurse/,
  );
});

test('links between articles, heading anchors and local images resolve', () => {
  const pages = new Map(articles.map((path) => ['/' + path.slice(0, -'index.html'.length), read(path)]));
  const broken = new Set();
  for (const [path, html] of pages) {
    for (const [, link] of html.matchAll(/<(?:a|img)\s[^>]*?\b(?:href|src)="([^"]+)"/g)) {
      const url = new URL(link, 'https://example.org' + path);
      if (url.origin !== 'https://example.org') continue;
      const target = pages.get(url.pathname);
      const exists = target
        ? !url.hash || target.includes('id="' + decodeURIComponent(url.hash.slice(1)) + '"')
        : existsSync('build' + url.pathname);
      if (!exists) broken.add(path + ' → ' + link);
    }
  }
  assert.deepEqual([...broken], []);
});

test('setup downloads match the docs release in the article and agent copy', () => {
  const release = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
  const download = release ? 'download/' + release : 'latest/download';
  for (const format of ['html', 'md']) {
    const article = read('overview/quick-start/index.' + format);
    for (const file of ['docker-compose.yml', 'example.env']) {
      assert.ok(article.includes('/immich-app/immich/releases/' + download + '/' + file), file);
    }
    if (release) assert.doesNotMatch(article, /immich-app\/immich\/releases\/latest\/download\//);
  }
});

test('the theme is applied before styles load even with Cloudflare Rocket Loader', () => {
  for (const path of articles) {
    const head = read(path).split('</head>')[0];
    const beforeStyles = head.split('<link rel="stylesheet"')[0];
    assert.ok(/<script data-cfasync="false">[^<]*starlight-theme[^<]*dataset\.theme/.test(beforeStyles), path);
  }
});
