// match: decides whether a rule applies to an address (switch state is handled by the store).

const hostMatches = (host, domain) => host === domain || host.endsWith('.' + domain);

const matchesHost = (route, host) =>
    !route.hosts || route.hosts.some(domain => hostMatches(host, domain));

/** A page's regex is tested against "host + path + query", e.g. "www.zhihu.com/search?q=1" (no #fragment). */
const pageMatches = (page, host, path, search = '') => page.match.test(host + path + search);

/** route = { hosts?, scope?: { only?: pages[], except?: pages[] } } */
function matchesRoute(route, host, path, search = '') {
    if (!matchesHost(route, host)) return false;
    const { scope } = route;
    if (scope?.only && !scope.only.some(page => pageMatches(page, host, path, search))) return false;
    if (scope?.except && scope.except.some(page => pageMatches(page, host, path, search))) return false;
    return true;
}
