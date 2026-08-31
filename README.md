# Crustdata Segment Briefing

A dashboard of 6 GTM segments (Law, Luxury, Tech, Consulting, Recruiting, HR),
each with a business case, live Crustdata signals, and outreach angles.

Enter a Crustdata API key in the sidebar, pick a segment, hit **Refresh**, and
the backend runs a live person-search for that segment's target titles.

## Run it

```
npm install
node server.js
```

Then open **http://localhost:3000**.

> Open the `localhost:3000` URL, not the `public/index.html` file directly.
> Opening the file over `file://` makes the browser unable to reach the
> backend, and every Refresh fails with a "Failed to parse URL" error.

The API key is entered in the browser and forwarded to this local server as a
request header. It is never written to disk and never committed.

## API details (confirmed live)

| | |
|---|---|
| Base URL | `https://api.crustdata.com` |
| Endpoint | `POST /person/search` |
| Auth | `Authorization: Bearer <API_KEY>` |
| Version | `x-api-version: 2025-11-01` |
| Cost | ~0.03 credits per result returned |

### Filter shape

`filters` takes a single condition or a condition group — **not** a bare array.
Leaf conditions use `field` / `type` / `value` with nested field paths:

```json
{
  "filters": {
    "op": "and",
    "conditions": [
      { "field": "experience.employment_details.current.company_industries",
        "type": "in", "value": ["Law Practice", "Legal Services"] },
      { "field": "experience.employment_details.current.title",
        "type": "in", "value": ["Partner", "General Counsel"] },
      { "field": "recently_changed_jobs", "type": "=", "value": true }
    ]
  },
  "limit": 15
}
```

Responses nest each person under `basic_profile` / `experience` / `education` /
`social_handles`; `server.js` flattens that into name, title, company, how
recently they moved, location, and LinkedIn URL.

### Filter values are a closed vocabulary

A plausible-but-wrong value returns **zero rows silently**. Every industry and
title in `SEGMENT_QUERIES` was verified against the live autocomplete endpoint.
Some intuitive titles simply do not exist in the taxonomy:

| Wanted | Does not exist — used instead |
|---|---|
| Family Office Principal / Director | `Private Wealth Advisor`, `Wealth Management Advisor`, `Private Banking Relationship Manager` |
| Trust and Estate Attorney, Private Client Attorney | `Estate Planning Attorney`, `Trust Officer` |
| Management Consulting (industry) | `Business Consulting and Services` |
| CHRO, VP People | `Chief People Officer`, `Vice President Human Resources` |

Before adding a title or industry, confirm it via the autocomplete endpoint
(free, no credits) rather than guessing.

## Known issue

The **outreach angle** section is meant to show a distinct strategy per persona
(e.g. Law splits "Partner & GC moves" from "Trust & estate / wealth-transfer"),
with each block's example built from a real matched person. Law behaves
correctly; the other segments were still not rendering as intended as of the
last session. Start debugging at `matchMove()` and `moveBlock()` in
`public/index.html` — likely either the title matching or which live person gets
selected per move.

## Segment → signal logic

| Segment | Primary signal |
|---|---|
| Law | Partner lateral moves, GC hires, trust & estate counsel |
| Luxury | Creative Director/CMO appointments, wealth-transfer intermediaries |
| Tech | Revenue leadership hires (CRO, VP Sales) |
| Consulting | Partner/Principal moves, new practice launches |
| Recruiting | Staffing firm leadership moves |
| HR | CPO / VP HR hires |

All six use `recently_changed_jobs` as the trigger — the signal is the move
itself, which is what opens a vendor evaluation window.
