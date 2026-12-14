# Proposal: emcee serves the Origin Declaration for the fronted fleet

*Status: proposal — not wired into the edge. Mounting it on a live front door that touches
hundreds a minute is a deploy decision, not mine to make.*

## Why emcee is the right place

The library's **OriginDeclaration** ships today only in the console, and names what is *"still
Direction, not yet released"*: **core's own `attach()` emission — the universal, every-response
version every origin gets regardless of app.** epistery-host sites already self-describe
(`AIDiscovery.mjs`, `console/index.mjs`). The classic publisher fleet behind the scout edge —
WordPress and the rest, the hundreds-a-minute — does **not**. It has no wallet, no manifest, no
README, and today a bot sourcing a fact from one of these sites scrapes SEO prose and hopes.

emcee already says its job is to *"identify authentic bots from evidence, answer them in the
declared form, and record what each was served."* It identifies and records. The missing verb is
**answer in the declared form** — serve the declaration. emcee is the one process that sees every
request for the whole fleet and holds (or can hold) a per-domain wallet via epistery Config. So
emcee is exactly where the "universal every-response emission" lands for the sites that can't emit
it themselves. The edge makes a dumb WordPress site speak for itself.

## What to serve

For every domain behind the front door:

| Surface | Content | Notes |
|---|---|---|
| `GET /.well-known/ai` | the **signed** domain manifest | built by `@epistery/client-lib` `buildManifest`, signed by that domain's wallet. **Reuse it — do not reinvent the manifest.** (One owner; AuthorsDeclare: never restate what a source declares.) |
| `GET /.well-known/epistery/readme` | the host-level README (markdown) | layer-1 conduct + the three facts + the ID-verification recipe. |
| `GET /llms.txt` | a **derived** markdown projection | the grassroots convention crawlers already look for. **Derived from the manifest, never hand-authored** — a hand roster is a second copy that outlives the truth (AuthorsDeclare). It points at `/.well-known/ai`, it does not restate it. |
| **every proxied response** | three `Link` headers | the universal emission. `rel="license"` **only when terms are declared** (absence is honest all-rights-reserved), `rel="describedby"` → the README, and an `epistery-id` link titled with the address. |

These are the exact names OriginDeclaration already ships in the console — align to them, don't
invent new ones. `rel="license"`, `rel="describedby"`, `rel="author"` are registered relations
every conformant client follows; there is nothing to ratify.

## How it fits `lib/front.mjs`

`front()` owns the request and never calls `next()`, so the declaration is served **inside** it:

1. **Intercept** the three declaration paths before proxying and answer them locally (they are the
   edge's to speak for, not the upstream's).
2. **Inject** the `Link` headers on the `up.on('response')` path, into `answer.headers` just before
   `res.writeHead` — so *every* page the fleet serves carries the three facts.

Everything else streams through untouched, exactly as now.

## Sketch — `lib/declare.mjs` (illustrative, not mounted)

```js
// Derives the Origin Declaration for a fronted domain from its epistery wallet.
// The manifest and README are epistery's to build; emcee only SERVES them at the
// edge and negotiates the form. No fact is authored here.
import { buildManifest } from '@epistery/client-lib/manifest';   // add as a dep

// signerFor(host) -> the domain's wallet from epistery Config, or null (no wallet =
// the site cannot yet sign; serve nothing rather than fake an origin).
export function declare({ signerFor, originOf }) {
  const PATHS = new Set(['/.well-known/ai', '/.well-known/epistery/readme', '/llms.txt']);

  async function manifestFor(host) {
    const signer = await signerFor(host);
    if (!signer) return null;
    return buildManifest({ domain: host, signer /*, license: declaredTermsFor(host) */ });
  }

  // 1) intercept the declaration paths; return true if handled
  async function maybeServe(req, res) {
    if (req.method !== 'GET' || !PATHS.has(req.path)) return false;
    const host = req.headers.host;
    const m = await manifestFor(host);
    if (!m) return false;                       // no wallet → let upstream answer (honest absence)
    if (req.path === '/.well-known/ai') { res.type('application/json').json(m); return true; }
    if (req.path === '/llms.txt')       { res.type('text/plain').send(llmsTxt(m)); return true; }
    res.type('text/markdown').send(readmeFrom(m)); return true;   // /.well-known/epistery/readme
  }

  // 2) the three Link headers for every other response
  function linkHeader(host, m) {
    const o = originOf(host);
    const links = [`<${o}/.well-known/epistery/readme>; rel="describedby"`,
                   `<${m.blockchain?.wallet}>; rel="epistery-id"; title="${m.blockchain?.wallet}"`];
    if (m.license?.declared) links.push(`<${m.license.url}>; rel="license"`);   // only when declared
    return links.join(', ');
  }

  return { maybeServe, linkHeader };
}

// llms.txt / README are DERIVED from m — projections, not a parallel description.
function llmsTxt(m)    { /* name, what this is, how to query, auth recipe, license, link to /.well-known/ai */ }
function readmeFrom(m) { /* markdown: the three facts + verify-the-ID recipe */ }
```

## What it needs before it can mount

- **A dependency on `@epistery/client-lib`** in emcee (for `buildManifest`) — a cross-package link.
  Test it locally with a relative install (`npm install ../../epistery/client-lib`); never publish to
  wire it.
- **`signerFor(host)`** — the per-domain wallet from epistery Config at the edge. No wallet → serve
  nothing and let the upstream answer: an honest absence, never a faked origin.
- **A test** (replay a request through `maybeServe` + header injection), matching the repo's
  `node --test` style.

## The payoff, in one line

A buyer's agent sourcing a sofa spec from a fleet publisher stops triangulating SEO prose and reads
a signed `/.well-known/ai` with the ID, the terms, and the README that says exactly how to ask — and
emcee records that it served it, which is the adnet hook: being the trusted answer is a placement.
