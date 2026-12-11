// store: toggle state in GM storage (site / feature / rule switches, panel group folding). Rules never touch this.
// Keys: beautify:site-enabled:<site> | beautify:<feature>-enabled:<site> | beautify:item:<feature>:<site>:<ruleId> | beautify:ui-group-collapsed:<group>

const Store = (() => {
    const keys = {
        site: siteId => `beautify:site-enabled:${siteId}`,
        feature: (siteId, feature) => `beautify:${feature}-enabled:${siteId}`,
        rule: (siteId, feature, ruleId) => `beautify:item:${feature}:${siteId}:${ruleId}`,
        legacyAll: siteId => `beautify:enabled:${siteId}`,   // 更早版本的单一总开关
        groupCollapsed: groupId => `beautify:ui-group-collapsed:${groupId}`,
    };

    // 本页写入或收到变更通知的值。读取时优先用它，避免依赖管理器的内部更新时机。
    const cache = new Map();

    const read = key => {
        if (cache.has(key)) return cache.get(key);
        const saved = GM_getValue(key, undefined);
        return typeof saved === 'boolean' ? saved : undefined;
    };
    const write = (key, value) => {
        cache.set(key, value);
        GM_setValue(key, value);
    };

    return {
        siteEnabled: site => read(keys.site(site.id)) ?? true,
        setSiteEnabled: (site, on) => write(keys.site(site.id), on),

        featureEnabled(site, feature) {
            const saved = read(keys.feature(site.id, feature));
            if (saved !== undefined) return saved;
            return GM_getValue(keys.legacyAll(site.id), true) !== false;   // 沿用旧版总开关
        },
        setFeatureEnabled: (site, feature, on) => write(keys.feature(site.id, feature), on),

        ruleEnabled(site, rule) {
            const saved = read(keys.rule(site.id, rule.feature, rule.id));
            if (saved !== undefined) return saved;
            // 旧版曾把 115vod 当独立站点，沿用它保存过的单条开关
            for (const legacyId of site.legacyIds) {
                const old = read(keys.rule(legacyId, rule.feature, rule.id));
                if (old !== undefined) return old;
            }
            return rule.defaultOn;
        },
        setRuleEnabled: (site, rule, on) => write(keys.rule(site.id, rule.feature, rule.id), on),

        /** 左栏分组是否折叠（界面状态，默认展开）。 */
        groupCollapsed: groupId => read(keys.groupCollapsed(groupId)) ?? false,
        setGroupCollapsed: (groupId, on) => write(keys.groupCollapsed(groupId), on),

        /** 该站点任何开关在别的标签页被修改时调用 onChange。 */
        watch(site, onChange) {
            if (typeof GM_addValueChangeListener !== 'function') return;
            const listen = key => GM_addValueChangeListener(key, (_name, _old, value) => {
                if (typeof value === 'boolean') cache.set(key, value);
                else cache.delete(key);
                onChange();
            });
            listen(keys.site(site.id));
            for (const { key: feature } of FEATURES) {
                listen(keys.feature(site.id, feature));
                for (const rule of site.rules[feature]) {
                    if (rule.kind !== 'note') listen(keys.rule(site.id, feature, rule.id));
                }
            }
        },
    };
})();
