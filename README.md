# Lead Finder

A personal tool for finding Instagram usernames of potential local customers and tracking each one from discovery to reply. Built for one user, hosted on Vercel.

It uses only official sources:

- **Meta Graph API** (through Meta's own login) for posts that tag your account and public data on Business and Creator accounts.
- **Google, through SerpApi,** for `site:instagram.com` web searches built from your keyword library.

It never asks for your Instagram password, never loads or scrapes instagram.com pages, and never sends messages, follows or likes. You do all outreach yourself in Instagram.

## What's in Phase 1

| Page | What it does |
| --- | --- |
| Dashboard | New leads to review, pipeline counts, best terms, results by source, API usage. Button to pull posts that tag your account. |
| Review | Goes through New leads one at a time. Keys: **Q** qualified, **X** not a fit, **U** appears under 18, **S** skip, **O** open profile. |
| Leads | Board (drag between stages) and table (filter, sort). Add usernames by hand, import CSV, export CSV (re-importing an export restores your leads, but not their history), check profile data. |
| Lead page | Stage, close reason, tags, notes, profile data, full history. |
| Keywords | The keyword library: add terms, record post counts, run web searches per term or all at once, see found/qualified/replied per term. Also searches for a person or business by name. |
| Settings | Connect or disconnect Instagram, test the connection, web search status and searches left. |

Leads closed as "Appears under 18" or "Asked not to be contacted" are hidden permanently and can't be added again.

### Profile images

Review and Leads show a small copy of each account's image, kept in your database because the original links expire. It comes from Meta for Business and Creator accounts, once Instagram is connected. For other accounts it's the picture Google shows next to the profile in search results, when there is one, so it may be missing or not the current profile photo. Running a search again fills in missing images for the accounts it finds.

Images are deleted when a lead is closed as "Appears under 18" or "Asked not to be contacted". CSV exports don't include them.

Hashtag search (Phase 2) needs Meta's App Review for Instagram Public Content Access. The keyword library already stores hashtags for it.

## Setup

### 1. Deploy to Vercel

1. Import this repository in Vercel (New Project).
2. In the project, go to **Storage** and add **Neon** (Postgres) from the Marketplace. It sets `DATABASE_URL` for you.
3. Add the environment variables below in **Settings > Environment Variables**, then redeploy.

| Variable | Value |
| --- | --- |
| `APP_PASSWORD` | Your login for this app. Use a long passphrase. |
| `SESSION_SECRET` | Random string, 32+ bytes. |
| `TOKEN_ENCRYPTION_KEY` | Another random string, 32+ bytes. Encrypts the stored Meta token. |
| `APP_URL` | Your app's URL, e.g. `https://your-app.vercel.app` |
| `META_APP_ID`, `META_APP_SECRET` | From your Meta developer app (step 3). |
| `SERP_API_KEY` | From your SerpApi dashboard (step 4). Leave blank to keep web search off. |
| `DEFAULT_CITY` | `Omaha` |
| `META_GRAPH_VERSION` | Optional. Defaults to `v27.0`. |
| `META_CONFIG_ID` | Optional. A Facebook Login for Business configuration ID, used instead of the scope list. |

Generate each random secret with:

```
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

### 2. Database tables

Every production deployment creates or updates the tables, and loads the starter keyword library if yours is empty. There's nothing to run by hand. Preview deployments skip this step.

To do it yourself instead, copy `DATABASE_URL` from Vercel into `.env.local` and run `npm install`, then `npm run db:migrate`.

### 3. Meta developer app

1. At [developers.facebook.com](https://developers.facebook.com), create an app (type: Business) and add **Facebook Login for Business** and the **Instagram** product.
2. In Facebook Login settings, add `https://your-app.vercel.app/api/auth/meta/callback` as a Valid OAuth Redirect URI. The Settings page shows the exact value.
3. Leave the app in development mode. As the app's admin, you can use these permissions on your own account without App Review: `instagram_basic`, `instagram_manage_comments`, `pages_show_list`, `pages_read_engagement`, `business_management`.
4. Add a privacy policy URL and a data deletion URL in App settings > Basic. Meta requires both for App Review in Phase 2.
5. In the app, go to **Settings > Connect Instagram**, sign in on Facebook's page, and allow the Page linked to your Instagram account.

### 4. SerpApi

1. Sign up at [serpapi.com](https://serpapi.com). The free plan includes 250 searches a month.
2. Copy the API key from your SerpApi dashboard into `SERP_API_KEY` in Vercel and redeploy.
3. Open Settings in the app. It checks the key and shows how many searches are left, without using one.

Google returns 10 results per page, and each page uses one search. "Run all enabled web terms" uses one search per enabled term.

Searching a term again continues where its last search stopped. Tick **Start from the top** to go back to Google's first results. A term also starts from the top after Google's last result, or when its query changes. Accounts you've already reviewed never return to Review.

**Search by name** adds accounts whose name or username contains every word you typed, and lists the other accounts it saw without adding them. It's a one-off search, so it always reads from the top.

Since December 2026, Google may refuse results past the first 30. When it does, the app treats that as the end of the term's results.

## Local development

```
cp .env.example .env.local   # fill in values
npm install
npm run db:migrate
npm run dev
```

## Notes

- Vercel's Hobby plan is meant for personal, non-commercial use. If Vercel's terms require Pro for a business tool, switching plans needs no code changes.
- Instagram's spam limits watch unsolicited DMs to personal accounts closely. Keep daily outreach low and each message personal.
- Instagram's API doesn't report a hashtag's post count. Record what you see in the Instagram app on the Keywords page.
