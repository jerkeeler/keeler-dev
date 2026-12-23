# Repository Guidelines

## Project Structure & Module Organization

- `src/` is the core Astro site. Key areas: `src/pages/` for routes, `src/layouts/` for page shells, `src/components/` for reusable UI, and `src/content/` for markdown/content collections (posts live in `src/content/posts/`).
- `src/assets/` holds source images/styles that are processed by Astro; `public/` is for static assets served as-is (e.g., `public/favicon.png`).
- `netlify/functions/` contains Netlify Functions (currently `schedule-deploy.cjs`).
- Build output goes to `dist/`.

## Now Page Artwork

- Keep game covers and all other artwork on `/now` in the tens of kilobytes per image. Resize and compress images or request a small variant from the provider.
- Before committing, verify that each image stays under 100 KB in the browser's Network panel and check the crop on desktop and mobile.

## Build, Test, and Development Commands

- `npm install` installs dependencies.
- `npm run dev` starts the Astro dev server at `http://localhost:3000`.
- `npm run build` builds the production site into `dist/`.
- `npm run preview` serves the production build locally.
- `npm run format` runs Prettier across the repo.
- `npm run astro -- <command>` runs Astro CLI helpers (e.g., `npm run astro -- check`).

## Coding Style & Naming Conventions

- Use Prettier with the repo config in `.prettierrc.cjs`; formatting is enforced via Husky + lint-staged on commit.
- Indentation and line wrapping follow Prettier defaults for Astro, JS/TS, CSS, and Markdown.
- Components in `src/components/` use PascalCase filenames (e.g., `Navbar.astro`), while folders are lowercase (e.g., `components/posts/`).

## Testing Guidelines

- `npm test` generates the post slug list and runs Node's test runner. Keep function tests in `netlify/*.test.ts` outside the deployed functions directory.

## Commit & Pull Request Guidelines

- Commit messages in history are short, imperative sentences (e.g., "Fix typo on now page"). Follow that style.
- Explain why the change matters and link related issues.
- For visual changes, capture desktop and mobile screenshots outside the repo. Attach them to the PR description with `gh pr create --attach` or `gh pr edit --attach`. Repeat the flag for each screenshot or GIF.
- For example, `gh pr edit --attach './desktop.png#Desktop layout' --attach './mobile.png#Mobile layout'` preserves the existing description. Verify both images render on GitHub.

## Configuration & Deployment Notes

- Site configuration lives in `astro.config.mjs`, `src/styles/global.css` (Tailwind), and `tsconfig.json`.
- Deploys are handled by Netlify; ensure `netilfy.toml` and `netlify/functions/` stay in sync with production behavior.
