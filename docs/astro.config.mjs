import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';
import { quickStart } from './src/guides.mjs';

const sections = ['Overview', 'Install', 'Features', 'Administration', 'Developer', 'Guides'];

export default defineConfig({
  site: 'https://docs.immich.app',
  outDir: './build',
  publicDir: './static',
  redirects: { '/': '/' + quickStart.slug + '/' },
  devToolbar: { enabled: false },
  vite: { plugins: [tailwindcss()] },
  integrations: [
    starlight({
      title: 'Immich Docs',
      favicon: '/img/immich-logo.svg',
      editLink: { baseUrl: 'https://github.com/immich-app/immich/edit/main/docs/' },
      markdown: { processedDirs: ['./docs'] },
      customCss: ['./src/styles/docs.css'],
      components: {
        Head: './src/components/Head.astro',
        ThemeProvider: './src/components/ThemeProvider.astro',
        Header: './src/components/Header.astro',
        TwoColumnContent: './src/components/Columns.astro',
        PageTitle: './src/components/Title.astro',
        Sidebar: './src/components/Sidebar.astro',
        LastUpdated: './src/components/LastUpdated.astro',
        Footer: './src/components/Footer.astro',
      },
      sidebar: [
        ...sections.map((label) => ({
          label,
          collapsed: true,
          items: [{ autogenerate: { directory: 'docs/' + label.toLowerCase() } }],
        })),
        'FAQ',
        'api',
      ],
      tableOfContents: { minHeadingLevel: 2, maxHeadingLevel: 4 },
      expressiveCode: {
        themes: ['github-dark', 'github-light'],
        styleOverrides: { borderRadius: '0.8rem', codeFontSize: '0.9rem' },
      },
    }),
  ],
});
