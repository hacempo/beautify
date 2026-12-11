// Loads dist/beautify.user.js into jsdom with Tampermonkey (GM_*) stubs and exposes its internals as `t`.
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const DIST = path.resolve(__dirname, '../../dist/beautify.user.js');
const BOOT = /if \(currentSite\) runtime = startRuntime\(currentSite\);\s*\}\)\(\);\s*$/;

function load({ url = 'https://www.zhihu.com/', html, store = {} } = {}) {
    let src = fs.readFileSync(DIST, 'utf8');
    if (!BOOT.test(src)) throw new Error('boot line not found: src/90-boot.js must end the bundle');
    src = src.replace(BOOT, m => 'globalThis.__t = { DATA, sites, groups, currentSite, matchesRoute, Store, RuleProbe };\n' + m);

    const dom = new JSDOM(html || '<!doctype html><html><head></head><body></body></html>', { url, runScripts: 'outside-only', pretendToBeVisual: true });
    const w = dom.window;
    const menu = [];
    w.ResizeObserver = class { observe() {} disconnect() {} unobserve() {} };
    w.matchMedia = query => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} });
    w.GM_registerMenuCommand = (name, fn) => menu.push({ name, fn });
    w.GM_getValue = (key, fallback) => (key in store ? store[key] : fallback);
    w.GM_setValue = (key, value) => { store[key] = value; };
    w.GM_addValueChangeListener = () => {};
    w.GM_info = { script: { version: (src.match(/@version\s+(\S+)/) || [])[1] } };
    w.eval(src);

    const doc = w.document;
    return {
        w, doc, store, menu, t: w.__t,
        css: () => doc.getElementById('beautify-style')?.textContent ?? '',
        openPanel() {
            menu[0].fn();
            return doc.getElementById('beautify-settings-host').shadowRoot;
        },
    };
}

/** Active rules (ignoring switches) of a site at a URL, grouped by page id. */
function activeRules(t, siteId, url) {
    const u = new URL(url);
    const site = t.sites.find(s => s.id === siteId);
    const byPage = {};
    for (const feature of ['style', 'block']) {
        for (const rule of site.rules[feature]) {
            if (t.matchesRoute(rule.route, u.hostname.toLowerCase(), u.pathname, u.search)) (byPage[rule.page] ||= []).push(rule.sel);
        }
    }
    return byPage;
}

const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
module.exports = { load, activeRules, tick };
