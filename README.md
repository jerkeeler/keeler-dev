# keeler.dev

[![Netlify Status](https://api.netlify.com/api/v1/badges/593e4c46-fc9a-4444-8847-8eeb6f089ed0/deploy-status)](https://app.netlify.com/sites/keeler-dev/deploys)

[keeler.dev](https://keeler.dev) is made using [astro](https://astro.build/) and is deployed using [netlify](https://www.netlify.com/).

## 🧞 Commands

All commands are run from the root of the project, from a terminal:

| Command                   | Action                                           |
| :------------------------ | :----------------------------------------------- |
| `npm install`             | Installs dependencies                            |
| `npm run dev`             | Starts local dev server at `localhost:3000`      |
| `npm run build`           | Build your production site to `./dist/`          |
| `npm run preview`         | Preview your build locally, before deploying     |
| `npm run astro ...`       | Run CLI commands like `astro add`, `astro check` |
| `npm run astro -- --help` | Get help using the Astro CLI                     |
| `npm test`                | Run the unit tests                               |

## Now page

Every build reads up to the four newest additions to the Goodreads Read shelf. Local and production builds request up to 50 recent Spotify plays. Music shows the latest track from each of four distinct lead artists, newest first. If fewer artists are available, other recent tracks fill the gaps without repeating songs. The scheduled function triggers a Netlify build on Sundays at 00:00 UTC. If Goodreads fails, the page links to the shelf. If Spotify returns fewer than four usable songs or fails, the page fills open spots from the fallback tracks in `src/spotify.ts`.

Set `BUILD_HOOK` to the URL of the Netlify build hook targeting `main`. Select the Production context and Functions scope and mark the URL as secret. Deploy previews use the fallback tracks and omit Training. Keep provider credentials out of preview contexts and never upload the entire local `.env` file.

### Connect Spotify

1. Create a personal Web API app in the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) with a Premium account. Set the redirect URI to `http://127.0.0.1:8888/callback`.
2. Set `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` in the gitignored root `.env`.
3. Run `npm run spotify:auth` and open the URL it prints. Approve `user-read-recently-played` within five minutes. The loopback callback saves `SPOTIFY_REFRESH_TOKEN` in `.env`.
4. Run `npm run build` and `npm run preview` to check `/now/`. The song titles, lead artists, links, and album covers in the generated page will be public after deployment.
5. Copy only those three Spotify variables to [Netlify](https://app.netlify.com/projects/keeler-dev/configuration/env). Use the Production context and Builds scope. Mark the client secret and refresh token as secret. Never prefix these variables with `PUBLIC_`.

[Spotify refresh tokens](https://developer.spotify.com/personal/documentation/web-api/concepts/refresh-tokens) expire after 180 days. Repeat step 3 and update the Netlify refresh token before rebuilding. Local builds save a replacement token if Spotify rotates it early. Hosted builds can only log a warning when this happens, so reconnect and update the Netlify token if you see that warning.

### Connect Strava

1. Create a single-athlete app in [Strava API settings](https://www.strava.com/settings/api) with callback domain `localhost`.
2. Set `STRAVA_CLIENT_ID` and `STRAVA_CLIENT_SECRET` in the root `.env`. Run `npm run strava:auth`, open the URL it prints, and grant `activity:read_all` to include Only You workouts. The callback saves `STRAVA_REFRESH_TOKEN`. If you previously granted `activity:read`, reconnect and replace the Netlify token.
3. Preview locally with `npm run build` and `npm run preview`. Local builds refresh the token in `.env` when Strava replaces it.
4. For weekly updates, set all three Strava variables in [Netlify](https://app.netlify.com/projects/keeler-dev/configuration/env) for **Production** with the **Functions** scope. Mark the client secret and refresh token as secret. Use the latest refresh token and remove the local copy after transferring it so local builds cannot invalidate the hosted token.
5. After deployment, run `schedule-deploy` once in Netlify Functions to populate Training immediately, or wait for Sunday. The scheduled function saves the current totals and any rotated token in separate Netlify Blobs before calling `BUILD_HOOK`. It encrypts the rotated token using the original refresh token. If you reauthorize, update `STRAVA_REFRESH_TOKEN` in Netlify and redeploy.

The build plugin passes the year, totals and cumulative weekly figures to Astro. Production builds publish the totals and sparklines. [Strava's API policy](https://www.strava.com/legal/api_policy) restricts display to the authenticated athlete. Review this restriction before enabling public updates.

Training uses the current Eastern calendar year and each activity's local start date. Running includes road, treadmill, trail and virtual runs. Walking excludes hikes. Cycling includes road, indoor, gravel, mountain, virtual, e-bike, handcycle and velomobile rides. Both running and cycling use the distance Strava reports.

Other workouts sums elapsed time for `Workout` and `WeightTraining` sessions. Total workouts sums elapsed time across all Strava activities, including those sessions, once each. Both include breaks. The fifth chart appears after the first scheduled refresh with the new totals.

The sparklines start at zero on January 1 and include the current partial week. Private activities contribute to the totals and trends. The site omits individual workouts and routes. A failed Strava refresh leaves the previous totals in place. Builds omit totals from prior years.

Hover, tap or drag on any sparkline to see all five totals through the nearest weekly point. Use the arrow keys to step through weeks and Home or End to jump to the first or latest point. Move the pointer away, tap outside the charts or press Escape to restore the year-to-date view.

## Like notifications

The production `like` function sends one email per IP address per post, on the first like. It uses the existing IP record to deduplicate clicks. The email includes the post link and total likes. Resend never receives the visitor's IP address or its hash.

Set these production variables in [Netlify](https://app.netlify.com/projects/keeler-dev/configuration/env) with access for Functions, then redeploy.

| Variable          | Value                                                                      |
| ----------------- | -------------------------------------------------------------------------- |
| `RESEND_API_KEY`  | A secret [Resend API key](https://resend.com/api-keys) with sending access |
| `LIKE_EMAIL_FROM` | A sender on a [verified domain](https://resend.com/domains)                |
| `LIKE_EMAIL_TO`   | The inbox that should receive alerts                                       |

For a test, use `onboarding@resend.dev` as the sender and your own [Resend account email](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain) as the recipient.

Missing settings disable delivery. If delivery fails, the function logs the failure and keeps the like. It does not retry or send alerts for earlier likes.

## Comment notifications

The blog posts comments directly to GitHub issues. The Create Comment Issues workflow opens new threads as the owner of `COMMENT_ISSUES_PAT` so GitHub [subscribes the author](https://docs.github.com/en/subscriptions-and-notifications/concepts/about-notifications#default-subscriptions). Give that token permission to create issues and push the issue numbers to the repository.

For email delivery, enable **Email** under **Participating, @mentions and custom** in [GitHub notification settings](https://github.com/settings/notifications). For existing [blog issues](https://github.com/jerkeeler/keeler-dev/issues?q=is%3Aissue%20label%3Ablog-comments), use **Subscribe** on each thread.

## Images

Make sure images are in a reasonable format before adding them to the website. Both for git reasons (not great with large binaries) and to reduce bandwidth usage. I would suggest using [ImageMagick](https://imagemagick.org/script/mogrify.php) and a command like:

```$bash
mogrify -resize 1000 -quality 75 -format jpg *.*
```

## Photo albums

See the [photo CLI guide](photos-cli/README.md) for installation, R2 configuration, publishing and cleanup. Keep image files outside the repository. Astro reads album and photo metadata from `src/content/`.
