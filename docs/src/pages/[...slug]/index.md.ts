import type { CollectionEntry } from 'astro:content';
import { getArticles } from '../../articles';
import type { APIRoute } from 'astro';
import exampleEnv from '../../../../docker/example.env?raw';
import { guides } from '../../guides.mjs';
import { origin, releaseNotes, source, version } from '../../release.mjs';

const partials = import.meta.glob<string>('../../../docs/partials/_*.{md,mdx}', {
  query: '?raw',
  import: 'default',
  eager: true,
});

export async function getStaticPaths() {
  const articles = await getArticles();
  return articles.map((entry) => ({ params: { slug: entry.id }, props: { entry } }));
}

function markdown(body: string, file: string): string {
  const imports = new Map<string, string>();
  return body
    .split(/(^[ \t]*```[^]*?^[ \t]*```[ \t]*$)/gm)
    .map((part, index) => {
      if (index % 2) return part;
      return part
        .replace(/^import (.+) from ['"](.+?)['"];$/gm, (_, name, path) => {
          if (path.startsWith('../partials/')) imports.set(name, path.slice(3));
          return '';
        })
        .replace(/<(\w+) \/>/g, (tag, name) => {
          const path = imports.get(name);
          return path ? markdown(partials['../../../docs/' + path], 'docs/' + path) : tag;
        })
        .replace(/<Code code=\{ExampleEnv\} .*?\/>/, () => '```bash\n' + exampleEnv.trimEnd() + '\n```')
        .replace(
          /^[ \t]*:::(\w+)(?:\[(.+)\])?$/gm,
          (_, type, title) => '**' + type[0].toUpperCase() + type.slice(1) + (title ? ' (' + title + ')' : '') + '**\n',
        )
        .replace(/^[ \t]*:::$/gm, '')
        .replace(
          /<TabItem label="(.+?)">|<summary>(.*?)<\/summary>/g,
          (_, tab, summary) => '**' + (tab ?? summary) + '**',
        )
        .replace(/<\/?(?:Tabs|TabItem|details|ins)\b[^>]*>|<span id="[^"]+"><\/span>|<svg\b.*?<\/svg>\s*/gs, '')
        .replace(/!\[(.*?)\]\(([^)]+)\)/g, (image, alt, path) =>
          path.startsWith('/') || path.startsWith('https:')
            ? image
            : '![' + alt + '](' + new URL(path, source(file)).href + '?raw=true)',
        )
        .replaceAll('](/', '](' + origin + '/')
        .replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, '\n\n');
    })
    .join('')
    .trim();
}

export const GET: APIRoute<{ entry: CollectionEntry<'docs'> }> = ({ props: { entry } }) => {
  const guide = guides.find(({ slug }) => slug === entry.id);
  const article = [
    '# ' + entry.data.title,
    `> Immich ${version} · [Documentation](${origin}/${entry.id}/) · [Release notes](${releaseNotes}) · [Source](${source(entry.filePath)})`,
    guide && guide.summary + ' ' + guide.caution,
    markdown(entry.body!, entry.filePath!),
  ];
  return new Response(article.filter(Boolean).join('\n\n') + '\n', {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' },
  });
};
