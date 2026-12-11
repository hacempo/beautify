// runtime: applies rules to the current page and re-applies on switch / route changes (SPA aware).

/**
 * X、知乎等单页应用会在不刷新的情况下切换路由。
 * 钩住 history.pushState / replaceState 并监听 popstate / hashchange，
 * 路由可能变化时调用 onPossibleChange。
 */
function watchRouteChanges(onPossibleChange) {
    for (const method of ['pushState', 'replaceState']) {
        const original = history[method];
        if (typeof original !== 'function' || original.__beautifyRouteHook) continue;

        const wrapped = function (...args) {
            const result = Reflect.apply(original, this, args);
            queueMicrotask(onPossibleChange);
            return result;
        };
        Object.defineProperty(wrapped, '__beautifyRouteHook', { value: true });

        try {
            Object.defineProperty(history, method, { configurable: true, writable: true, value: wrapped });
        } catch (error) {
            // 某些页面限制修改 History 实例；popstate 仍能覆盖后退 / 前进。
        }
    }
    window.addEventListener('popstate', onPossibleChange);
    window.addEventListener('hashchange', onPossibleChange);
}

/** 在当前网站上启动：套用规则，并在开关 / 路由变化时重新套用。 */
function startRuntime(site) {
    const scripts = createScriptRunner(site);
    const routeListeners = new Set();   // 设置面板订阅路由变化，用来重新检测规则状态
    let path = location.pathname;
    let search = location.search;   // 参数也参与页面判断（如 forum.php?mod=viewthread）

    const isSwitchedOn = rule =>
        Store.siteEnabled(site) &&
        Store.featureEnabled(site, rule.feature) &&
        Store.ruleEnabled(site, rule);
    const isActive = rule => isSwitchedOn(rule) && matchesRoute(rule.route, host, path, search);

    /** 按当前开关与路径，重新生成整张样式表并通知脚本规则。 */
    function refresh() {
        const css = FEATURES.flatMap(({ key }) =>
            site.rules[key]
                .filter(rule => rule.kind === 'css' && isActive(rule))
                .map(StyleEngine.toCss)
        );
        StyleEngine.mount(css.join('\n\n'));
        scripts.update(isActive);
    }

    Store.watch(site, refresh);
    watchRouteChanges(() => {
        if (location.pathname === path && location.search === search) return;
        path = location.pathname;
        search = location.search;
        refresh();   // 避免 /home 的规则残留到帖子页等其他路由
        routeListeners.forEach(listener => listener());
    });
    refresh();

    return {
        site,
        refresh,
        /** 路径变化（刷新之后）时调用 listener；返回取消订阅的函数。 */
        subscribe(listener) {
            routeListeners.add(listener);
            return () => routeListeners.delete(listener);
        },
    };
}
