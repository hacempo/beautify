// model: turns the (build-time validated) DATA into runtime objects.
//
//   site = { id, name, hosts, legacyIds, pages, routes, rules: { style[], block[] } }
//   page = { id, label, match? }            pages[0] is always the built-in "global" page
//   rule = { id, feature, kind, sel, title, location, what, pos, page, isGlobal,
//            css, script, media, route, scopeInfo, defaultOn }

/** 'a > b' → ['a', 'b']; a first segment equal to the page label is dropped (the tab already shows it). */
function toLocation(at, pageLabel) {
    const parts = String(at || '').split('>').map(part => part.trim()).filter(Boolean);
    if (parts[0] === pageLabel) parts.shift();
    return parts;
}

const describePage = page => '/' + page.match.source + '/';

/**
 * Which addresses a rule applies to:
 *  - explicit scope ({ only } / { except }, global-page rules only) → those pages
 *  - otherwise a page that has a `match` binds its rules to that page
 *  - otherwise (global page, or a page without `match`) → no address restriction
 * `info` is what the panel shows; `bound` means the restriction comes from the page itself.
 */
function compileScope(site, raw, page) {
    const info = { declared: false, bound: false, only: [], except: [] };
    let route;
    if (raw.scope) {
        const mode = raw.scope.only ? 'only' : 'except';
        const pages = raw.scope[mode].map(id => site.routes[id]);
        route = { [mode]: pages };
        info.declared = true;
        info[mode] = pages.map(p => ({ label: p.label, detail: describePage(p) }));
    } else if (page.match) {
        route = { only: [page] };
        info.declared = true;
        info.bound = true;
        info.only.push({ label: page.label, detail: describePage(page) });
    }
    return { route, info };
}

function buildRule(site, feature, raw) {
    const kind = raw.script ? 'script' : raw.note ? 'note' : 'css';
    const page = site.pages.find(p => p.id === raw.page);
    const scope = compileScope(site, raw, page);
    return {
        id: raw.id,
        feature,
        kind,
        sel: raw.sel,
        title: raw.title || raw.sel,
        location: toLocation(raw.at, page.label),   // in-page directory levels (without the tab name)
        what: raw.what ?? DEFAULT_WHAT[feature],
        pos: raw.pos || '',
        page: raw.page,
        isGlobal: raw.page === GLOBAL_PAGE,
        css: raw.css,
        script: raw.script,
        media: raw.media,
        route: { hosts: raw.hosts, scope: scope.route },
        scopeInfo: scope.info,
        defaultOn: kind !== 'note' && !raw.off,
    };
}

function buildSite(raw) {
    const pages = [
        { id: GLOBAL_PAGE, label: GLOBAL_LABEL },
        ...raw.pages.map(p => ({ id: p.id, label: p.label, match: p.match ? new RegExp(p.match) : undefined })),
    ];
    const site = {
        id: raw.id,
        name: raw.name,
        hosts: raw.hosts,
        legacyIds: raw.legacyIds || [],
        pages,
        routes: Object.fromEntries(pages.filter(p => p.match).map(p => [p.id, p])),   // pages that have an address
        rules: {},
    };
    for (const { key } of FEATURES) {
        site.rules[key] = (raw[key] || []).map(rule => buildRule(site, key, rule));
    }
    return site;
}

const sites = DATA.sites.map(buildSite);
const groups = DATA.groups.map(group => ({
    id: group.id,
    name: group.name,
    sites: group.sites.map(id => sites.find(site => site.id === id)),
}));
const currentSite = sites.find(site => site.hosts.some(domain => hostMatches(host, domain)));
