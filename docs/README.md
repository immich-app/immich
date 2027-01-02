# Immich documentation

The docs use [Astro](https://astro.build/), [Starlight](https://starlight.astro.build/) and [Tailwind CSS](https://tailwindcss.com/).

Run these commands from the repository root.

```sh
mise //docs:install
mise //docs:start
```

Open <http://localhost:3005> to see changes as you edit. Articles live in `docs/docs`. Use Markdown for most pages and MDX for pages that import shared content or components. Files in `docs/docs/partials` start with an underscore and do not get their own pages.

Set the page title in frontmatter. Use `sidebar.order` to set a position within a section and `sidebar.label` for a shorter link label. If a URL changes, add a redirect in `docs/static/_redirects`.

## Check your changes

```sh
mise //docs:format
mise //docs:lint
mise //docs:check
mise //docs:build
mise //docs:preview
```

The build copies the OpenAPI spec, generates the static site in `docs/build` and runs the docs tests. Use the preview to check search, which needs the built Pagefind index.

Each release builds its own site. GitHub tag builds use the release tag for the documentation version and for downloads from GitHub Releases. Other builds use Next. The version selector gets archived releases from the Immich version service.

Copy for Agent uses the Markdown at `index.md` under each article URL. The site lists these copies in `/llms.txt`.
