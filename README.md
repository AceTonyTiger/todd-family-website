# Our Family Heritage

A private, invitation-only family archive interface. The family-facing address is https://tinyurl.com/OurFamilyGenerations and redirects to the existing GitHub Pages site at https://acetonytiger.github.io/todd-family-website/. The frontend is a static React and TypeScript app. Family records and private media are served by Supabase only after authentication and membership checks; they are not stored in this repository or in the Pages build.

GitHub Pages is public hosting. Unauthenticated visitors see the sign-in screen. Database row-level security and private Storage policies enforce access independently of the interface.

## Deployment

The `main` branch workflow builds and publishes the site to GitHub Pages. For a repository named `todd-family-website`, the project URL is `https://<owner>.github.io/todd-family-website/`.

Configure these repository settings before enabling deployment:

- Variable `VITE_SUPABASE_URL`: the hosted Supabase project URL.
- Variable `VITE_SUPABASE_PUBLISHABLE_KEY`: the browser-safe publishable key. Never use a service-role or secret key here.
- Optional secret `GEOAPIFY_API_KEY`: a browser key restricted to the final Pages origin. The site can deploy without it, but map address autocomplete stays disabled until the key is added.

Set `GITHUB_PAGES=true` for the build. Vite derives the repository path from GitHub Actions' `GITHUB_REPOSITORY` value. Do not commit `.env` files, archive exports, database dumps, backups, private media, or personal records.

## Build locally

Requirements: Node.js 22 and npm.

```sh
npm ci
GITHUB_PAGES=true npm run build
```

The built static assets are written to `dist/`. They contain the sign-in application and public design assets only. Private data access is performed through authenticated Supabase APIs with server-side RLS and Storage policies.
