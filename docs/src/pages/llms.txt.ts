import { getArticles } from '../articles';
import { guides } from '../guides.mjs';
import { origin, version } from '../release.mjs';

export async function GET() {
  const articles = await getArticles();
  const lines = [
    '# Immich ' + version,
    '',
    '> Check the server version and installation method before suggesting commands. For upgrades, confirm the current and target versions. For restores, confirm the backup version and the location of the original media.',
    '',
    '## Start here',
    '',
  ];
  const link = (slug: string, title: string) =>
    `* [${title.replaceAll('[', '(').replaceAll(']', ')')}](${origin}/${slug}/index.md)`;
  for (const guide of guides) {
    if (!articles.some(({ id }) => id === guide.slug)) continue;
    lines.push(link(guide.slug, guide.label) + ' ' + guide.summary + ' ' + guide.caution);
  }
  const other = articles.filter(({ id }) => !guides.some(({ slug }) => slug === id));
  const groups = Object.groupBy(other, ({ id }) => (id.includes('/') ? id.split('/')[0] : 'reference'));
  for (const [group, pages] of Object.entries(groups).sort()) {
    lines.push('', '## ' + group[0].toUpperCase() + group.slice(1), '');
    for (const page of pages!.sort((a, b) => a.data.title.localeCompare(b.data.title))) {
      lines.push(link(page.id, page.data.title));
    }
  }
  return new Response(lines.join('\n') + '\n');
}
