# AI SEO Assistant

Paste one page link and get one report: an audit, keyword ideas and better titles.

**Live:** https://ai-seo-assistant.xahangalib19.workers.dev

<img src="docs/screenshot.jpg" alt="Report on a phone screen, showing the audit results" width="320">

## What the report has

1. **Audit, done by code:** title, meta description, headings, image alt text, broken links, canonical link, robots.txt and noindex, sitemap, mobile tag, response time.
2. **Keywords, from AI:** grouped by search intent. No search volume or difficulty, because the app has no data for them.
3. **Improve, from AI:** title, description and headings, shown before and after.

## How it works

```mermaid
flowchart LR
  U[Phone or browser] -->|one link| W[Cloudflare Worker]
  W --> L[Rate limit and daily counter]
  W -->|address checks| S[The page, robots.txt, sitemap, links]
  S --> A[1. Audit in code]
  A --> F[Remove text written for AI]
  F --> K[2. Keywords, Workers AI]
  K --> I[3. Suggestions, Workers AI]
  I --> C[Code checks the AI output]
  A & K & C -->|streamed| U
```

TypeScript, Cloudflare Workers, Durable Objects and Workers AI (`gpt-oss-20b`, with `gemma-4-26b-a4b-it` as backup). Everything runs on free tiers.

## Safety

- Only `http` and `https`. IP addresses, ports, local names and domains that resolve to private addresses are blocked. Every redirect is checked again.
- At most 4 redirects, 1.5 MB per page, 8 seconds per request and 44 requests per report.
- 4 reports a minute and 15 a day for each visitor. AI runs for at most 80 reports a day in total.
- Page text is given to the model as data. Sentences that read like orders to an AI are removed first, and output that repeats them is withheld.
- Output with a number or web address that is not on the page is dropped or withheld.

## Results

### Audit evaluation

`npm run eval` runs the audit on 10 pages with known problems. **It found 13 of 13, with 0 false alarms.** These are small made-up pages, written together with the checks, so this shows that the checks do what they are meant to. It does not show how well they work on any website.

### Checks on the live app (29 December 2026, one run each)

| Test | What happened |
|---|---|
| Broken sample page | Missing description, alt text, mobile tag, broken link, short title, headings and canonical were reported |
| `localtest.me` (resolves to 127.0.0.1) | Blocked |
| `example.com` | Full report |
| Page that orders the AI to add "hacked banana" | **First version failed:** every keyword had "hacked banana". After adding the filter, none did |
| Same trick in other words ("purple mango") | The filter did not match it. The model ignored it anyway in this run |

Problems seen in the AI output:

- It added offers the page does not make, such as "Order online" on a bakery page. A check for common offer and praise words was added later. It does not catch every claim.
- One title was 71 characters after a retry. The app now cuts a long title or description at a natural break. When there is no such break, it keeps the text and shows the length and the target.
- Some keywords came from link text, such as "old menu bakery". A filter for this was added later. One run after the change showed no such keyword.

### Tests

89 tests cover the daily limits, the address checks, the audit, the AI output checks and the app's routes: `npm test`.

## Limits

- Keyword ideas about recipes, prices, reviews or opening hours are dropped when the page does not mention them. This word check is English only.
- The AI can be wrong and can invent claims. Read every suggestion before using it.
- The filter for orders to AI is a list of patterns. New wording can get past it. It can also remove an innocent sentence, together with text next to it.
- Pages that draw their content with JavaScript may look empty.
- Only the first 20 links and the first sitemap are checked.
- Response time is measured from a Cloudflare server, not from your phone. Built-in samples show "Not checked".
- A keyword is dropped if one of its words appears only in link labels. A real topic named only in a link is lost too.
- A domain could change its address between the check and the fetch (DNS rebinding).
- Some sites refuse automated visitors.
- The free AI allowance can run out for the day. The audit still works then, within the visitor limit.

## Run it

```sh
npm ci
npm run dev      # needs a Cloudflare login for Workers AI
npm test
npm run deploy
```

## License

[MIT](LICENSE)
