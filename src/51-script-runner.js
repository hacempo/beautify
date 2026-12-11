// script runner: dispatches each script rule's active state to its handler.

/** 当前站点上的脚本规则运行器：把各规则的生效状态分发给对应处理器。 */
function createScriptRunner(site) {
    const groups = new Map();   // 处理器名 → { rules, handler }
    for (const { key } of FEATURES) {
        for (const rule of site.rules[key]) {
            if (rule.kind !== 'script' || !matchesHost(rule.route, host)) continue;
            const createHandler = SCRIPT_HANDLERS[rule.script];
            if (!createHandler) { warn(`未知的 script 处理器 "${rule.script}"：${site.id}/${rule.id}`); continue; }
            if (!groups.has(rule.script)) groups.set(rule.script, { rules: [], handler: createHandler() });
            groups.get(rule.script).rules.push(rule);
        }
    }
    return {
        /** isActive(rule) 决定该规则当前是否生效。 */
        update(isActive) {
            for (const { rules, handler } of groups.values()) {
                handler.update(Object.fromEntries(rules.map(rule => [rule.id, isActive(rule)])));
            }
        },
    };
}
