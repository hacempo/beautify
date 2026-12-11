// ui panel: the settings dialog (Shadow DOM). Layout: top bar / sidebar (grouped, foldable sites) /
// page tabs / probe bar / rule tree (美化, 屏蔽). Rule rows come straight from the model.

/**
 * @param {object}   ctx
 * @param {object[]} ctx.sites        全部站点（模型）
 * @param {object[]} ctx.groups       左栏分组 [{ id, name, sites }]
 * @param {object}   ctx.currentSite  当前网页所属站点（可能为 undefined）
 * @param {Function} ctx.onSiteChange 某站点的开关被改动后调用（用于立即刷新当前页）
 * @param {Function} ctx.onRoute      订阅当前页路径变化；返回取消订阅的函数
 */
function openSettingsPanel(ctx) {
    if (panelHost && panelHost.isConnected) {
        panelHost.shadowRoot.querySelector('.close-button').focus();
        return;
    }

    const state = {
        site: ctx.currentSite || ctx.sites[0],
        pageBySite: new Map(),   // 记住每个站点上次停留的页签
    };
    const statusCells = [];   // 当前页签里每条规则的状态徽标，检测时逐个刷新
    let probeTimer = 0;
    let unsubscribeRoute = null;

    // ── 骨架 ──
    const panelEl = el('div');
    panelEl.id = 'beautify-settings-host';
    const shadow = panelEl.attachShadow({ mode: 'open' });
    panelHost = panelEl;

    const styleEl = el('style');
    styleEl.textContent = PANEL_CSS;

    const currentName = el('div', 'current-name', state.site.name);
    const saveHint = el('div', 'save-hint', '开关修改后会立即生效');
    const closeButton = el('button', 'close-button', '×');
    closeButton.type = 'button';
    closeButton.title = '关闭设置';
    closeButton.setAttribute('aria-label', '关闭设置');
    closeButton.addEventListener('click', closePanel);

    const topTitle = el('div', 'top-title');
    topTitle.append(el('div', 'eyebrow', 'BEAUTIFY SETTINGS'), currentName);
    const topbar = el('header', 'topbar');
    topbar.append(
        el('div', 'brand-mark', 'B'), topTitle, el('div', 'top-spacer'),
        saveHint, el('div', 'version-label', 'v' + SCRIPT_VERSION), closeButton
    );

    const siteList = el('nav', 'site-list');
    siteList.setAttribute('aria-label', '网站设置');
    const sidebar = el('aside', 'sidebar');
    sidebar.append(el('div', 'side-heading', '网站列表'), siteList);

    const pagebar = el('nav', 'pagebar');
    pagebar.setAttribute('aria-label', '页面类型');
    const probeBar = el('div', 'probe-bar');
    const mainInner = el('div', 'main-inner');
    const main = el('main', 'main');
    main.append(mainInner);
    const rightPanel = el('section', 'right-panel');
    rightPanel.append(pagebar, probeBar, main);

    const content = el('div', 'content');
    content.append(sidebar, rightPanel);
    const shell = el('div', 'shell');
    shell.append(topbar, content);
    shadow.append(styleEl, shell);

    // ── 行为 ──
    function closePanel() {
        window.removeEventListener('keydown', onKeyDown);
        clearTimeout(probeTimer);
        if (unsubscribeRoute) unsubscribeRoute();
        if (panelEl.parentNode) panelEl.parentNode.removeChild(panelEl);
        if (panelHost === panelEl) panelHost = null;
    }

    function onKeyDown(event) {
        if (event.key === 'Escape') closePanel();
    }

    const updateSavedHint = site => {
        saveHint.textContent = ctx.currentSite?.id === site.id
            ? '已自动保存 · 当前页面立即生效'
            : '已自动保存 · 进入对应网站时生效';
    };

    /** 开关改动后的统一收尾：当前网页所属站点要立即重新套用规则。 */
    const afterChange = site => {
        if (ctx.currentSite?.id === site.id) ctx.onSiteChange(site);
        updateSavedHint(site);
        refreshProbe();
    };

    // ── 检测：规则在当前页是否生效 ──
    function paintStatus({ pill }, result) {
        const meta = RuleProbe.STATES[result.state];
        pill.className = 'rule-status tone-' + meta.tone;
        pill.textContent = result.state === 'active' ? `${meta.label} · ${result.hits}` : meta.label;
        pill.title = result.detail;
    }

    function refreshProbe() {
        const site = state.site;
        probeBar.replaceChildren();
        if (ctx.currentSite?.id !== site.id) {
            probeBar.append(el('span', '', `当前网页不属于「${site.name}」，规则是否生效只能在该网站的页面上查看。`));
            return;
        }

        const results = new Map();
        const tally = { ok: 0, nohit: 0, mismatch: 0, off: 0 };
        for (const { key } of FEATURES) {
            for (const rule of site.rules[key]) {
                const result = RuleProbe.evaluate(site, rule);
                results.set(rule, result);
                const bucket = RuleProbe.STATES[result.state].bucket;
                if (bucket) tally[bucket]++;
            }
        }
        for (const cell of statusCells) paintStatus(cell, results.get(cell.rule));

        const routeNames = RuleProbe.currentRoutes(site).map(def => def.label);
        probeBar.append(el('span', '', '当前页面'), el('span', 'probe-path', location.pathname + location.search));
        if (Object.keys(site.routes).length) {
            probeBar.append(el('span', '', routeNames.length ? '· ' + routeNames.join('、') : '· 未匹配任何已定义的路由'));
        }
        const chips = [
            ['生效', 'ok', tally.ok, '开关打开、路径符合，且（美化 / 屏蔽）选择器命中了元素；脚本规则只判开关与路径'],
            ['未命中', 'warn', tally.nohit, '开关打开、路径符合，但页面上找不到元素或选择器无效：单页规则可能已失效（页面刚切换时可能是暂时的）'],
            ['不符', 'mute', tally.mismatch, '域名、路径（含作用域）或媒体查询不符合当前页面，本页不生效'],
            ['已关闭', 'off', tally.off, '被站点 / 总开关 / 单条开关关闭'],
        ];
        for (const [label, tone, count, title] of chips) {
            const chip = el('span', 'probe-chip tone-' + tone, `${label} ${count}`);
            chip.title = title;
            probeBar.append(chip);
        }
        const button = el('button', 'probe-button', '重新检测');
        button.type = 'button';
        button.addEventListener('click', refreshProbe);
        probeBar.append(button);
    }

    const rulesOnPage = (site, pageId) => Object.fromEntries(
        FEATURES.map(({ key }) => [key, site.rules[key].filter(rule => rule.page === pageId)])
    );
    const countRulesOnPage = (site, pageId) =>
        FEATURES.reduce((sum, { key }) => sum + rulesOnPage(site, pageId)[key].length, 0);

    // ── 规则行（目录树里的「文件」）──
    function renderRuleRow(site, rule) {
        const row = el('div', 'rule-row rule-' + rule.feature);
        const details = el('div', 'rule-details');

        // 第一行：元素标识符 + 作用域徽标（白名单显示生效页面，黑名单显示失效页面）
        const selectorLine = el('div', 'rule-selector', rule.sel);
        const scopeBadge = buildScopeBadge(rule);
        if (scopeBadge) selectorLine.append(scopeBadge);
        details.append(selectorLine);

        // 第二行：人话描述，同一行右侧是方位词
        if (rule.what || rule.pos) {
            const meta = el('div', 'rule-meta-line');
            if (rule.what) meta.append(el('span', 'rule-detail-line', rule.what));
            if (rule.pos) meta.append(el('span', 'rule-position-text', rule.pos));
            details.append(meta);
        }

        if (rule.kind === 'note') {
            details.append(el('span', 'pending-badge', '仅展示 · 不启用'));
            const info = el('div', 'rule-info');
            info.append(details);
            row.append(info);
            return row;
        }

        const info = el('div', 'rule-info');
        info.append(details);

        const checkbox = el('input', 'rule-toggle');
        checkbox.type = 'checkbox';
        checkbox.checked = Store.ruleEnabled(site, rule);
        checkbox.title = '启用或关闭此项';
        const syncLabel = () =>
            checkbox.setAttribute('aria-label', (checkbox.checked ? '关闭' : '开启') + rule.title);
        syncLabel();
        checkbox.addEventListener('change', () => {
            Store.setRuleEnabled(site, rule, checkbox.checked);
            syncLabel();
            afterChange(site);
        });

        row.append(info);
        if (ctx.currentSite?.id === site.id) {   // 只有当前网页所属的站点才能检测
            const pill = el('span', 'rule-status');
            statusCells.push({ pill, rule });
            row.append(pill);
        }
        row.append(checkbox);
        return row;
    }

    // ── 目录节点（可折叠）──
    function renderTreeNode(site, name, node, depth = 0) {
        const group = el('details', 'path-group path-depth-' + depth);
        group.open = true;

        const summary = el('summary', 'path-summary');
        summary.append(el('span', '', name), el('span', 'path-count', countTreeRules(node) + ' 项'));

        const body = el('div', 'path-rule-list');
        for (const rule of node.rules) body.append(renderRuleRow(site, rule));
        for (const [childName, child] of node.children) body.append(renderTreeNode(site, childName, child, depth + 1));

        group.append(summary, body);
        return group;
    }

    // ── 「美化」「屏蔽」分组：总开关 + 目录树 ──
    function renderFeatureGroup(site, page, feature, label, rules) {
        if (!rules.length) return null;

        const group = el('section', 'group');
        const heading = el('div', 'group-heading');
        heading.append(el('div', 'group-title', label), el('div', 'group-desc', '区域作为目录，元素作为文件。'));

        const master = makeToggle({
            checked: Store.featureEnabled(site, feature),
            labelText: label,
            onChange: enabled => {
                Store.setFeatureEnabled(site, feature, enabled);
                group.classList.toggle('master-off-' + feature, !enabled);
                afterChange(site);
            },
        });
        group.classList.toggle('master-off-' + feature, !master.input.checked);

        const head = el('div', 'group-head');
        head.append(heading, master.label);

        const list = el('div', 'rule-list');
        // 最顶级目录固定是页签名；直接属于它的规则（at 省略）排在它的子目录之前
        list.append(renderTreeNode(site, page.label, buildLocationTree(rules)));

        group.append(head, list);
        return group;
    }

    // ── 页面栏与规则区 ──
    function renderPage(site, pageId) {
        state.pageBySite.set(site.id, pageId);
        mainInner.replaceChildren();
        statusCells.length = 0;

        const page = site.pages.find(p => p.id === pageId);
        const onPage = rulesOnPage(site, pageId);
        const groups = el('div', 'groups');
        for (const { key, label } of FEATURES) {
            const group = renderFeatureGroup(site, page, key, label, onPage[key]);
            if (group) groups.append(group);
        }
        if (!groups.children.length) {
            groups.append(el('div', 'empty', '这个页面暂时没有美化或屏蔽规则。'));
        }
        mainInner.append(groups);
        refreshProbe();

        for (const button of pagebar.querySelectorAll('.page-tab')) {
            const active = button.dataset.pageId === pageId;
            button.classList.toggle('active', active);
            if (active) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        }
        updateSavedHint(site);
    }

    function renderSite(site) {
        state.site = site;
        currentName.textContent = site.name;
        rightPanel.classList.toggle('site-disabled', !Store.siteEnabled(site));
        pagebar.replaceChildren();

        // 只显示有规则的页签
        const tabs = site.pages.filter(page => countRulesOnPage(site, page.id) > 0);
        for (const page of tabs) {
            const button = el('button', 'page-tab');
            button.type = 'button';
            button.dataset.pageId = page.id;
            button.append(el('span', '', page.label), el('span', 'page-tab-count', String(countRulesOnPage(site, page.id))));
            button.addEventListener('click', () => renderPage(site, page.id));
            pagebar.append(button);
        }

        const remembered = state.pageBySite.get(site.id);
        const initialPage = tabs.some(page => page.id === remembered)
            ? remembered
            : (tabs[0]?.id ?? site.pages[0].id);
        renderPage(site, initialPage);

        for (const button of siteList.querySelectorAll('.site-button')) {
            const active = button.dataset.siteId === site.id;
            button.classList.toggle('active', active);
            if (active) button.setAttribute('aria-current', 'page');
            else button.removeAttribute('aria-current');
        }
        for (const { head, siteIds } of groupHeads) head.classList.toggle('has-active', siteIds.has(site.id));
    }

    // ── 左栏：网站列表 ──
    function renderSiteRow(site) {
        const total = FEATURES.reduce((sum, { key }) => sum + site.rules[key].length, 0);

        const button = el('button', 'site-button');
        button.type = 'button';
        button.dataset.siteId = site.id;
        button.append(el('span', 'site-name', site.name), el('span', 'site-count', String(total)));
        button.addEventListener('click', () => renderSite(site));

        const toggleLabel = el('label', 'site-row-toggle');
        const toggle = el('input', 'switch');
        toggle.type = 'checkbox';
        toggle.checked = Store.siteEnabled(site);
        toggle.title = '启用或关闭' + site.name + '的整个网站功能';
        toggle.setAttribute('aria-label', toggle.title);
        toggle.addEventListener('change', () => {
            Store.setSiteEnabled(site, toggle.checked);
            if (state.site === site) rightPanel.classList.toggle('site-disabled', !toggle.checked);
            afterChange(site);
        });
        toggleLabel.append(toggle);

        const row = el('div', 'site-row');
        row.append(button, toggleLabel);
        return row;
    }

    // 分组折叠：折叠状态保存到存储，下次打开保持
    const groupHeads = [];
    for (const group of ctx.groups || [{ id: 'all', name: '全部', sites: ctx.sites }]) {
        const wrap = el('section', 'side-group');
        const head = el('button', 'side-group-head');
        head.type = 'button';
        head.append(el('span', 'side-group-caret', '▾'), el('span', 'side-group-name', group.name), el('span', 'side-group-count', String(group.sites.length)));
        const body = el('div', 'side-group-body');
        for (const site of group.sites) body.append(renderSiteRow(site));

        const applyCollapsed = collapsed => {
            body.hidden = collapsed;
            wrap.classList.toggle('collapsed', collapsed);
            head.setAttribute('aria-expanded', String(!collapsed));
        };
        applyCollapsed(Store.groupCollapsed(group.id));
        head.addEventListener('click', () => {
            const collapsed = !body.hidden;
            applyCollapsed(collapsed);
            Store.setGroupCollapsed(group.id, collapsed);
        });

        wrap.append(head, body);
        siteList.append(wrap);
        groupHeads.push({ head, siteIds: new Set(group.sites.map(site => site.id)) });
    }

    renderSite(state.site);
    // 单页应用切换路由后：立即重测一次，等页面渲染后再测一次
    unsubscribeRoute = ctx.onRoute?.(() => {
        refreshProbe();
        clearTimeout(probeTimer);
        probeTimer = setTimeout(refreshProbe, 600);
    }) || null;
    window.addEventListener('keydown', onKeyDown);
    (document.body || document.documentElement).appendChild(panelEl);
    closeButton.focus();
}
