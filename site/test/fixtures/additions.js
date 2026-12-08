'use strict';

// The exact phase-2 additions to the three pages: the services block, its
// CSS and the Professional services footer links. Tests subtract these from
// the files on disk to prove nothing else changed since the stored fixtures
// (reference/current-site/index.html for page A, b-before-services.html and
// writeup-before-services.html in this directory for page B and the
// write-up).

const SERVICES_CSS =
  '  .services-cta { border-top: var(--edge); background: var(--paper); padding: 26px 0; }\n' +
  '  .services-cta h2 { margin: 0 0 4px; font-size: 18px; letter-spacing: 0.04em; }\n' +
  '  .services-cta p { margin: 0; font-size: 16px; max-width: 640px; }\n' +
  '  .services-cta p + p { margin-top: 10px; }\n' +
  '  .services-cta a { font-weight: 700; text-underline-offset: 3px; }\n' +
  '  .services-cta a:hover, .services-cta a:focus-visible { color: var(--rust); }\n' +
  '\n';

const SERVICES_BLOCK =
  '<section class="services-cta">\n' +
  '  <div class="wrap">\n' +
  '    <h2>Want it built for you?</h2>\n' +
  "    <p>TurkeyCode's maker takes on client builds.</p>\n" +
  '    <p><a href="/contact/">Get in touch</a></p>\n' +
  '  </div>\n' +
  '</section>\n' +
  '\n';

const FOOTER_LINK_A =
  ' &nbsp;/&nbsp; <a href="/services/">Professional services</a>';
const FOOTER_LINK_B =
  '    <p><a href="/services/">Professional services</a></p>\n';
const FOOTER_LINK_WRITEUP =
  ' · <a href="/services/">Professional services</a>';

// The services-links-phase additions: the Services item in page A's top bar
// nav.
const NAV_LINK_SERVICES_A =
  '      <a href="/services/">Services</a>\n';
// The top-bar phase: page A's nav gains a Blog link after Services, and
// every other page (page B and the write-up included) gains the same top
// bar and its CSS. Page B's earlier hero Services link was replaced by it.
const NAV_LINK_BLOG_A =
  '      <a href="/blog/">Blog</a>\n';
const TOP_BAR = "<header class=\"top\">\n  <div class=\"wrap\">\n    <a class=\"brand\" href=\"/\" aria-label=\"TurkeyCode home\">\n      <svg viewBox=\"0 0 32 32\" aria-hidden=\"true\"><rect width=\"32\" height=\"32\" fill=\"#b4441c\"/><circle cx=\"16\" cy=\"12\" r=\"6\" fill=\"#f6ecd9\"/><path d=\"M12.5 26l2-11h3l2 11z\" fill=\"#f6ecd9\"/></svg>\n      TurkeyCode\n    </a>\n    <nav>\n      <a href=\"/services/\">Services</a>\n      <a href=\"/blog/\">Blog</a>\n      <a href=\"https://github.com/TurkeyCode-ai/turkeycode#readme\">Docs</a>\n      <a class=\"npm\" href=\"https://www.npmjs.com/package/turkeycode\">npm</a>\n      <a href=\"https://github.com/TurkeyCode-ai/turkeycode\">GitHub</a>\n    </nav>\n  </div>\n</header>\n\n";
const TOP_BAR_CSS = "  .top { border-bottom: var(--edge); background: var(--paper); color: var(--stone); }\n  .top .wrap { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 14px; padding-bottom: 14px; }\n  .brand { display: flex; align-items: center; gap: 10px; font-weight: 900; letter-spacing: 0.06em; text-transform: uppercase; text-decoration: none; color: inherit; }\n  .brand svg { width: 30px; height: 30px; flex: none; }\n  .top nav { display: flex; gap: 18px; font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; line-height: 1.4; }\n  .top nav a { color: inherit; text-decoration: none; border-bottom: 3px solid transparent; }\n  .top nav a:hover, .top nav a:focus-visible, .top nav a[aria-current=\"page\"] { color: inherit; border-bottom-color: var(--rust); }\n  @media (max-width: 520px) { .top .wrap { flex-wrap: wrap; row-gap: 6px; } .top nav { flex-wrap: wrap; gap: 12px; font-size: 13px; } .top nav a.npm { display: none; } }\n";

// The SDD-phase additions: one About SDD footer link per page, after the
// Professional services link, with the anchor itself identical everywhere.
const FOOTER_LINK_SDD_A =
  ' &nbsp;/&nbsp; <a href="/sdd/">About SDD</a>';
const FOOTER_LINK_SDD_B =
  '    <p><a href="/sdd/">About SDD</a></p>\n';
const FOOTER_LINK_SDD_WRITEUP =
  ' · <a href="/sdd/">About SDD</a>';

// The blog-phase additions: one Blog footer link on pages A and B, between
// Professional services and About SDD.
const FOOTER_LINK_BLOG_A =
  ' &nbsp;/&nbsp; <a href="/blog/">Blog</a>';
const FOOTER_LINK_BLOG_B =
  '    <p><a href="/blog/">Blog</a></p>\n';

// The link-preview phase: canonical, Open Graph and Twitter tags in the
// head of pages A, B and the write-up, pointing at their og.png cards.
const OG_META_A = "<link rel=\"canonical\" href=\"https://turkeycode.ai/\">\n<meta property=\"og:site_name\" content=\"TurkeyCode\">\n<meta property=\"og:image\" content=\"https://turkeycode.ai/og.png\">\n<meta property=\"og:image:width\" content=\"1200\">\n<meta property=\"og:image:height\" content=\"630\">\n<meta property=\"og:image:alt\" content=\"TurkeyCode: one prompt to a tested app. Open source CLI, MIT.\">\n<meta name=\"twitter:card\" content=\"summary_large_image\">\n<meta name=\"twitter:title\" content=\"TurkeyCode\">\n<meta name=\"twitter:description\" content=\"Unattended development: one prompt in, a tested app out. Open source, any stack, any agent.\">\n<meta name=\"twitter:image\" content=\"https://turkeycode.ai/og.png\">\n";
const OG_META_B = "<link rel=\"canonical\" href=\"https://turkeycode.ai/\">\n<meta property=\"og:type\" content=\"website\">\n<meta property=\"og:site_name\" content=\"TurkeyCode\">\n<meta property=\"og:title\" content=\"TurkeyCode\">\n<meta property=\"og:description\" content=\"Unattended development: one prompt in, a tested app out. Open source, any stack, any agent.\">\n<meta property=\"og:url\" content=\"https://turkeycode.ai/\">\n<meta property=\"og:image\" content=\"https://turkeycode.ai/og.png\">\n<meta property=\"og:image:width\" content=\"1200\">\n<meta property=\"og:image:height\" content=\"630\">\n<meta property=\"og:image:alt\" content=\"TurkeyCode: one prompt to a tested app. Open source CLI, MIT.\">\n<meta name=\"twitter:card\" content=\"summary_large_image\">\n<meta name=\"twitter:title\" content=\"TurkeyCode\">\n<meta name=\"twitter:description\" content=\"Unattended development: one prompt in, a tested app out. Open source, any stack, any agent.\">\n<meta name=\"twitter:image\" content=\"https://turkeycode.ai/og.png\">\n";
const OG_META_WRITEUP = "<link rel=\"canonical\" href=\"https://turkeycode.ai/how-it-was-tested/\">\n<meta property=\"og:type\" content=\"article\">\n<meta property=\"og:site_name\" content=\"TurkeyCode\">\n<meta property=\"og:title\" content=\"We tested this site before we built it\">\n<meta property=\"og:description\" content=\"One sentence, simulated visitors and AI agents, then TurkeyCode built the winner in 27 minutes. The numbers, what it found, and what it cannot tell us.\">\n<meta property=\"og:url\" content=\"https://turkeycode.ai/how-it-was-tested/\">\n<meta property=\"og:image\" content=\"https://turkeycode.ai/how-it-was-tested/og.png\">\n<meta property=\"og:image:width\" content=\"1200\">\n<meta property=\"og:image:height\" content=\"630\">\n<meta property=\"og:image:alt\" content=\"We tested this site before we built it: 10 of 13 pass marks, built in 27 minutes.\">\n<meta name=\"twitter:card\" content=\"summary_large_image\">\n<meta name=\"twitter:title\" content=\"We tested this site before we built it\">\n<meta name=\"twitter:description\" content=\"One sentence, simulated visitors and AI agents, then TurkeyCode built the winner in 27 minutes. The numbers, what it found, and what it cannot tell us.\">\n<meta name=\"twitter:image\" content=\"https://turkeycode.ai/how-it-was-tested/og.png\">\n";

// Remove each chunk from html, throwing unless it appears exactly once.
const FAVICON_LINKS =
  '<link rel="icon" href="/favicon.ico" sizes="32x32">\n<link rel="icon" href="/favicon.svg" type="image/svg+xml">\n<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n';

function strip(html, chunks) {
  for (const chunk of chunks) {
    const first = html.indexOf(chunk);
    if (first === -1) {
      throw new Error('chunk missing: ' + JSON.stringify(chunk.slice(0, 60)));
    }
    if (html.indexOf(chunk, first + 1) !== -1) {
      throw new Error('chunk not unique: ' + JSON.stringify(chunk.slice(0, 60)));
    }
    html = html.slice(0, first) + html.slice(first + chunk.length);
  }
  return html;
}

module.exports = {
  FAVICON_LINKS,
  FOOTER_LINK_BLOG_A,
  FOOTER_LINK_BLOG_B,
  SERVICES_CSS,
  SERVICES_BLOCK,
  FOOTER_LINK_A,
  FOOTER_LINK_B,
  FOOTER_LINK_WRITEUP,
  NAV_LINK_SERVICES_A,
  NAV_LINK_BLOG_A,
  OG_META_A,
  OG_META_B,
  OG_META_WRITEUP,
  TOP_BAR,
  TOP_BAR_CSS,
  FOOTER_LINK_SDD_A,
  FOOTER_LINK_SDD_B,
  FOOTER_LINK_SDD_WRITEUP,
  strip,
};
