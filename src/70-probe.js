// probe: read-only check of whether each rule takes effect on the current page (shown in the panel).
// Order: note -> off -> host -> address -> script -> media -> selector -> element hits.
// On SPAs elements can appear after the route changes, so a fresh "未命中" may be temporary.

const RuleProbe = (() => {
    const STATES = {
        active: { label: '生效', tone: 'ok', bucket: 'ok' },
        script: { label: '脚本运行', tone: 'ok', bucket: 'ok' },
        nohit: { label: '未命中', tone: 'warn', bucket: 'nohit' },
        badsel: { label: '选择器无效', tone: 'bad', bucket: 'nohit' },
        media: { label: '媒体不符', tone: 'mute', bucket: 'mismatch' },
        route: { label: '路径不符', tone: 'mute', bucket: 'mismatch' },
        host: { label: '域名不符', tone: 'mute', bucket: 'mismatch' },
        off: { label: '已关闭', tone: 'off', bucket: 'off' },
        note: { label: '仅展示', tone: 'mute', bucket: null },
    };

    function offReason(site, rule) {
        if (!Store.siteEnabled(site)) return '站点总开关已关闭';
        if (!Store.featureEnabled(site, rule.feature)) {
            return `「${FEATURES.find(feature => feature.key === rule.feature).label}」总开关已关闭`;
        }
        if (!Store.ruleEnabled(site, rule)) return '这条规则的开关已关闭';
        return '';
    }

    /** 当前页面上，这条规则的状态：{ state, detail, hits? }。 */
    function evaluate(site, rule) {
        const path = location.pathname;
        const search = location.search;
        if (rule.kind === 'note') return { state: 'note', detail: '仅展示，不生效' };

        const off = offReason(site, rule);
        if (off) return { state: 'off', detail: off };
        if (!matchesHost(rule.route, host)) return { state: 'host', detail: `当前域名 ${host} 不在规则的 hosts 内` };
        if (!matchesRoute(rule.route, host, path, search)) return { state: 'route', detail: `当前地址 ${path}${search} 不在规则的作用域内` };
        if (rule.kind === 'script') return { state: 'script', detail: '脚本规则：只能检测开关与路径，无法检测页面元素' };
        if (rule.media && !window.matchMedia(rule.media).matches) {
            return { state: 'media', detail: `当前窗口不满足媒体查询 ${rule.media}` };
        }

        let hits;
        try {
            hits = document.querySelectorAll(rule.sel).length;
        } catch (error) {
            return { state: 'badsel', detail: '浏览器无法解析这个选择器' };
        }
        return hits
            ? { state: 'active', hits, detail: `选择器命中 ${hits} 个元素` }
            : { state: 'nohit', hits: 0, detail: '开关和路径都满足，但页面上没有匹配的元素：可能还没加载出来，也可能选择器已失效' };
    }

    /** 站点里已定义的路由中，哪些匹配当前路径。 */
    const currentRoutes = site =>
        Object.values(site.routes).filter(page => pageMatches(page, host, location.pathname, location.search));

    return { STATES, evaluate, currentRoutes };
})();
