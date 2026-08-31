// server.js
//
// Minimal backend for the segment-signal dashboard.
// The frontend never talks to Crustdata directly — it calls THIS server,
// which holds the API key server-side and proxies the request. That's
// what avoids the CORS + key-exposure problems a pure static HTML file has.
//
// Run locally with:
//   npm install
//   node server.js
// Then open http://localhost:3000

const express = require('express');
const app = express();
app.use(express.json());
app.use(express.static('public'));

const CRUSTDATA_BASE_URL = 'https://api.crustdata.com';
const CRUSTDATA_API_VERSION = '2025-11-01';

// ---- Segment → Crustdata query mapping ------------------------------
// field paths and values are confirmed live against crustdata_autocomplete_person_v2
// (the v2 /person/search/autocomplete endpoint) — plausible-but-wrong strings
// return zero rows silently, so every value below is one autocomplete actually returned.
const TITLE_FIELD = 'experience.employment_details.current.title';
const INDUSTRY_FIELD = 'experience.employment_details.current.company_industries';
const RECENTLY_CHANGED_JOBS = { field: 'recently_changed_jobs', type: '=', value: true };

const SEGMENT_QUERIES = {
  law: {
    // 'Estate Planning Attorney' / 'Trust Officer' are the confirmed-valid stand-ins for
    // "Trust and Estate Attorney" / "Private Client Attorney" — neither of those exact
    // strings exists in the live title vocabulary.
    filters: [
      { field: INDUSTRY_FIELD, type: 'in', value: ['Law Practice', 'Legal Services'] },
      { field: TITLE_FIELD, type: 'in', value: ['Partner', 'General Counsel', 'Estate Planning Attorney', 'Trust Officer'] },
      RECENTLY_CHANGED_JOBS,
    ],
  },
  luxury: {
    // 'Family Office Principal/Director' isn't in the live title vocabulary either —
    // 'Private Wealth Advisor', 'Wealth Management Advisor', and 'Private Banking
    // Relationship Manager' are the confirmed-valid wealth-transfer titles.
    filters: [
      { field: INDUSTRY_FIELD, type: 'in', value: ['Luxury Goods & Jewelry', 'Apparel & Fashion'] },
      { field: TITLE_FIELD, type: 'in', value: ['Creative Director', 'Chief Marketing Officer', 'Private Wealth Advisor', 'Wealth Management Advisor', 'Private Banking Relationship Manager'] },
      RECENTLY_CHANGED_JOBS,
    ],
  },
  tech: {
    filters: [
      { field: INDUSTRY_FIELD, type: 'in', value: ['Software Development', 'Information Technology & Services'] },
      { field: TITLE_FIELD, type: 'in', value: ['Chief Revenue Officer', 'Vice President of Sales'] },
      RECENTLY_CHANGED_JOBS,
    ],
  },
  consulting: {
    filters: [
      { field: INDUSTRY_FIELD, type: 'in', value: ['Business Consulting and Services'] },
      { field: TITLE_FIELD, type: 'in', value: ['Partner', 'Principal'] },
      RECENTLY_CHANGED_JOBS,
    ],
  },
  recruiting: {
    filters: [
      { field: INDUSTRY_FIELD, type: 'in', value: ['Staffing and Recruiting'] },
      { field: TITLE_FIELD, type: 'in', value: ['Managing Partner', 'Director of Recruiting'] },
      RECENTLY_CHANGED_JOBS,
    ],
  },
  hr: {
    filters: [
      { field: TITLE_FIELD, type: 'in', value: ['Chief People Officer', 'Vice President Human Resources'] },
      RECENTLY_CHANGED_JOBS,
    ],
  },
};

const RESULTS_PER_REFRESH = 15;

// ---- Crustdata call wrapper ------------------------------------------
async function callCrustdata(apiKey, segmentConfig) {
  const res = await fetch(`${CRUSTDATA_BASE_URL}/person/search`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${apiKey}`,
      'x-api-version': CRUSTDATA_API_VERSION,
    },
    // The API wants a single PersonSearchCondition or a PersonSearchConditionGroup
    // ({op, conditions}) — leaf conditions use {field, type, value}, not the older
    // {filter_type, type, value} shape.
    body: JSON.stringify({
      filters: { op: 'and', conditions: segmentConfig.filters },
      limit: RESULTS_PER_REFRESH,
    }),
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Crustdata ${res.status}: ${text}`);
  }
  // Set DEBUG_DUMP_RESPONSE=<path> to write the raw payload somewhere for
  // inspection. Off by default — the response contains personal data.
  if (process.env.DEBUG_DUMP_RESPONSE) {
    require('fs').writeFileSync(process.env.DEBUG_DUMP_RESPONSE, text);
  }
  return JSON.parse(text);
}

// ---- Response shaping --------------------------------------------------
// v2 responses nest each person under basic_profile / experience / education /
// social_handles. Handles are defensive about exact shape (single object vs.
// array-of-one) since that's being confirmed against a live payload.
function relativeTime(dateStr) {
  if (!dateStr) return null;
  const then = new Date(dateStr);
  if (isNaN(then)) return null;
  const days = Math.floor((Date.now() - then.getTime()) / 86400000);
  if (days < 0) return null;
  if (days < 14) return `${Math.max(days, 0)}d ago`;
  if (days < 60) return `${Math.floor(days / 7)}w ago`;
  if (days < 730) return `${Math.floor(days / 30)}mo ago`;
  return `${Math.floor(days / 365)}y ago`;
}

function asOne(x) {
  if (Array.isArray(x)) return x[0] || {};
  return x || {};
}

function normalizePerson(p) {
  const bp = p.basic_profile || p;
  const currentEmp = asOne(
    (p.experience && p.experience.employment_details && p.experience.employment_details.current)
      || (p.current_employers && p.current_employers[0])
  );
  const school = asOne(
    (p.education && p.education.schools)
      || p.education_background
  );
  const loc = bp.location;
  const location = (typeof loc === 'string' ? loc : loc && [loc.city, loc.state, loc.country].filter(Boolean).join(', '))
    || p.region || null;
  const linkedinUrl = (p.social_handles && p.social_handles.professional_network_identifier
    && p.social_handles.professional_network_identifier.profile_url)
    || p.linkedin_profile_url || p.linkedin_url || null;

  return {
    name: bp.name || null,
    headline: bp.headline || null,
    title: currentEmp.title || null,
    company: currentEmp.company_name || currentEmp.name || null,
    start_date: currentEmp.start_date || null,
    moved_relative: relativeTime(currentEmp.start_date),
    location,
    education: school.school || school.institute_name || null,
    linkedin_url: linkedinUrl,
  };
}

function extractPeople(json) {
  const list = Array.isArray(json) ? json
    : json.profiles || json.results || json.people || json.data || [];
  return list.map(normalizePerson);
}

// ---- Route -------------------------------------------------------------
app.post('/api/signals/:segment', async (req, res) => {
  const { segment } = req.params;
  const apiKey = req.headers['x-crustdata-key'];

  if (!apiKey) {
    return res.status(400).json({ error: 'Missing Crustdata API key (x-crustdata-key header).' });
  }

  const config = SEGMENT_QUERIES[segment];
  if (!config) {
    return res.status(404).json({ error: `Unknown segment: ${segment}` });
  }

  try {
    const raw = await callCrustdata(apiKey, config);
    res.json({ segment, fetched_at: new Date().toISOString(), people: extractPeople(raw) });
  } catch (err) {
    console.error(err);
    res.status(502).json({ error: err.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log(`Segment dashboard running at http://localhost:${PORT}`));
