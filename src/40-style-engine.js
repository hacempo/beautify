// style engine: turns active css / block rules into one <style> element (works before <head> exists).

const StyleEngine = (() => {
    const STYLE_ELEMENT_ID = 'beautify-style';
    let styleEl = null;
    let headWatcher = null;   // document-start 时 <head> 可能还不存在，等它出现

    function toCss(rule) {
        const body = rule.feature === 'block'
            ? '    display: none !important;'
            : Object.entries(rule.css)
                .map(([property, value]) => `    ${property}: ${value} !important;`)
                .join('\n');
        const block = `${rule.sel} {\n${body}\n}`;
        return rule.media ? `@media ${rule.media} {\n${block}\n}` : block;
    }

    const stopHeadWatcher = () => {
        if (!headWatcher) return;
        headWatcher.disconnect();
        headWatcher = null;
    };

    /** 把 <style> 挂到 <head>（没有就先挂 <html>）。返回 <head> 是否已存在。 */
    const attach = () => {
        const target = document.head || document.documentElement;
        if (target && styleEl && styleEl.parentNode !== target) target.appendChild(styleEl);
        return Boolean(document.head);
    };

    /** 注入 CSS；传空字符串则移除样式表。 */
    function mount(css) {
        if (!css) {
            if (styleEl?.parentNode) styleEl.parentNode.removeChild(styleEl);
            styleEl = null;
            stopHeadWatcher();
            return;
        }
        if (!styleEl) {
            styleEl = document.createElement('style');
            styleEl.id = STYLE_ELEMENT_ID;
        }
        styleEl.textContent = css;

        if (attach()) {
            stopHeadWatcher();
        } else if (!headWatcher) {
            headWatcher = new MutationObserver(() => { if (attach()) stopHeadWatcher(); });
            headWatcher.observe(document, { childList: true, subtree: true });
        }
    }

    return { toCss, mount };
})();
