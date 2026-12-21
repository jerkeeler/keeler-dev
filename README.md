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

## Photo collections

See the [photo CLI guide](photos-cli/README.md) for installation, R2 configuration, publishing and cleanup. Keep image files outside the repository. Astro reads collection and photo metadata from `src/content/`.
