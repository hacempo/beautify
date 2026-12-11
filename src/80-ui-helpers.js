// ui helpers: DOM builders shared by the panel (el, toggles, location tree, scope badge).

let panelHost = null;   // 同一时间只开一个面板

const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
};

/** 带标签文字的开关。onChange 收到新的勾选状态。 */
function makeToggle({ checked, className = 'master-toggle', labelText, onChange }) {
    const label = el('label', className);
    if (labelText) label.append(el('span', '', labelText));
    const input = el('input', 'switch');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    label.append(input);
    return { label, input };
}

// ---- 目录树 ----

/** 规则列表 → 按 rule.location 分层的目录树（根节点 = 页签名，由调用方命名）。 */
function buildLocationTree(rules) {
    const root = { children: new Map(), rules: [] };
    for (const rule of rules) {
        let node = root;
        for (const segment of rule.location) {
            if (!node.children.has(segment)) node.children.set(segment, { children: new Map(), rules: [] });
            node = node.children.get(segment);
        }
        node.rules.push(rule);
    }
    return root;
}

const countTreeRules = node =>
    node.rules.length + [...node.children.values()].reduce((sum, child) => sum + countTreeRules(child), 0);

/**
 * 规则的作用域徽标：白名单显示生效页面，黑名单显示失效页面。
 * 全站规则显示「全站」；由 page 隐式绑定到页面的规则不显示（页签已经说明了页面）。
 */
function buildScopeBadge(rule) {
    const { declared, bound, only, except } = rule.scopeInfo;
    const names = items => items.map(item => item.label).join('、');
    const details = items => items
        .map(item => (item.label === item.detail ? item.label : `${item.label}：${item.detail}`))
        .join('\n');

    if (bound) return null;

    let text, tone, title;
    if (only.length) {
        text = '白名单 · 仅 ' + names(only) + (except.length ? ' · 排除 ' + names(except) : '');
        tone = 'only';
        title = '只在这些页面生效：\n' + details(only) + (except.length ? '\n其中不生效：\n' + details(except) : '');
    } else if (except.length) {
        text = '黑名单 · 不含 ' + names(except);
        tone = 'except';
        title = '这些页面不生效，其余页面都生效：\n' + details(except);
    } else if (declared || rule.isGlobal) {
        text = '全站';
        tone = 'all';
        title = '没有页面限制：站点所有页面都生效';
    } else {
        return null;
    }
    const badge = el('span', 'scope-badge scope-' + tone, text);
    badge.title = title;
    return badge;
}
