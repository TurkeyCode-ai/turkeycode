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
// nav, and the single small Services link at the top right of page B's hero
// with the CSS that places and styles it.
const NAV_LINK_SERVICES_A =
  '      <a href="/services/">Services</a>\n';
const HERO_SERVICES_LINK_B =
  '    <a class="hero-services" href="/services/">Services</a>\n';
const HERO_SERVICES_CSS_B =
  '  .hero-services { position: absolute; top: 20px; right: 20px; z-index: 1; font-size: 15px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--cream); text-decoration: none; border-bottom: 3px solid transparent; text-shadow: 0 2px 0 #000; }\n' +
  '  .hero-services:hover, .hero-services:focus-visible { border-bottom-color: var(--rust); }\n' +
  '  @media (max-width: 760px) { .hero .hero-in { padding-top: 60px; } }\n';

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
  HERO_SERVICES_LINK_B,
  HERO_SERVICES_CSS_B,
  FOOTER_LINK_SDD_A,
  FOOTER_LINK_SDD_B,
  FOOTER_LINK_SDD_WRITEUP,
  strip,
};
