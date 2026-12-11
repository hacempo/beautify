const test = require('node:test');
const assert = require('node:assert/strict');
const { load, activeRules, tick } = require('./harness');

const pages = (t, id, url) => Object.keys(activeRules(t, id, url)).sort();

test('every page only gets its own rules (real URLs)', () => {
    const { t } = load();
    assert.deepEqual(pages(t, 'tieba', 'https://tieba.baidu.com/index/tbwise/feed'), ['global', 'home']);
    assert.deepEqual(pages(t, 'tieba', 'https://tieba.baidu.com/p/11271497436?prev=index&source=a0-bindex-c-d-e0#/'), ['global', 'thread']);
    assert.deepEqual(pages(t, '115', 'https://115.com/?cid=0&offset=0&mode=wangpan'), ['cloud']);
    assert.deepEqual(pages(t, '115', 'https://115vod.com/?pickcode=abc&share_id=0'), ['play']);
    assert.deepEqual(pages(t, 'nga', 'https://ngabbs.com/thread.php?fid=524&rand=67'), ['global', 'home']);
    assert.deepEqual(pages(t, 'nga', 'https://ngabbs.com/read.php?tid=48074264'), ['detail', 'global']);
    assert.deepEqual(pages(t, '123pan', 'https://yun.123pan.cn/'), ['cloud']);
    assert.deepEqual(pages(t, '123pan', 'https://1811790071.share.123pan.cn/123pan/2MHDVv-9yo1d?pwd=0R2d'), ['share']);
    for (const url of ['https://www.zhihu.com/', 'https://www.zhihu.com/follow']) assert.ok(activeRules(t, 'zhihu', url).home, url);
    assert.deepEqual(pages(t, 'zhihu', 'https://www.zhihu.com/question/1/answer/2'), ['global', 'question']);
    assert.deepEqual(pages(t, 'zhihu', 'https://www.zhihu.com/search?q=a'), ['global', 'search']);
    assert.deepEqual(pages(t, 'zhihu', 'https://zhuanlan.zhihu.com/p/2114398842120573883'), ['global', 'zhuanlan']);
    assert.deepEqual(activeRules(t, 'zhihu', 'https://zhuanlan.zhihu.com/p/1').global.sort(), ['.CornerButtonsGroup', '.Post-Sub', '.Reward']);
    assert.deepEqual(pages(t, 'southplus', 'https://south-plus.net/simple/index.php?'), []);
    assert.deepEqual(pages(t, 'southplus', 'https://south-plus.net/simple/index.php?f9.html.html'), ['global', 'tea']);
    assert.deepEqual(pages(t, 'southplus', 'https://south-plus.net/simple/index.php?t3123456.html'), ['global', 'post']);
    assert.deepEqual(pages(t, 'southplus', 'https://south-plus.net/simple/index.php?f90.html'), []);
    assert.deepEqual(pages(t, 'xsijishe', 'https://xsijishe.com/forum.php?mod=viewthread&tid=1&mobile=2'), ['global', 'post']);
    assert.deepEqual(pages(t, 'xsijishe', 'https://xsijishe.com/forum.php?mod=viewthreadx'), ['global']);
    assert.deepEqual(pages(t, 'laowang', 'https://laowang.vip/forum.php?mod=viewthread&tid=3399974'), ['global', 'post']);
    assert.deepEqual(pages(t, 'laowang', 'https://laowang.vip/'), ['global']);
    assert.deepEqual(pages(t, 'sehuatang', 'https://sehuatang.net/forum.php?mod=forumdisplay&fid=95'), ['forum']);
    assert.deepEqual(pages(t, 'sehuatang', 'https://sehuatang.net/'), []);
});

test('global rules with a blacklist skip the listed pages', () => {
    const { t } = load();
    assert.ok(!activeRules(t, 'zhihu', 'https://www.zhihu.com/search?q=a').global.includes('.ContentItem-actions'));
    assert.ok(activeRules(t, 'zhihu', 'https://www.zhihu.com/question/1').global.includes('.ContentItem-actions'));
});

test('stylesheet follows the current page, including query-only navigation', async () => {
    const e = load({ url: 'https://south-plus.net/simple/index.php?f9.html.html' });
    assert.ok(e.css().includes('.by') && e.css().includes('.pages') && !e.css().includes('.blockquote'));
    e.w.history.pushState({}, '', '/simple/index.php?t3123456.html');
    await tick();
    assert.ok(e.css().includes('.blockquote') && e.css().includes('.pages'));
    e.w.history.pushState({}, '', '/simple/index.php?');
    await tick();
    assert.ok(!e.css().includes('.pages') && !e.css().includes('.blockquote'));
});

test('x.com injects its four global rules (custom properties included)', () => {
    const css = load({ url: 'https://x.com/home' }).css();
    assert.match(css, /--x-main-column-width: 100% !important/);
    assert.match(css, /\.hidden \{\s*display: none !important/);
});

test('sidebar: grouped in the configured order, fold state persists in storage', () => {
    const store = {};
    let e = load({ url: 'https://www.zhihu.com/search?q=a', store });
    let sr = e.openPanel();
    let groups = [...sr.querySelectorAll('.side-group')];
    assert.deepEqual(groups.map(g => g.querySelector('.side-group-name').textContent), ['论坛', '视频', '网盘', '灰产', '聚合', '论坛']);
    assert.deepEqual([...groups[0].querySelectorAll('.site-name')].map(x => x.textContent), ['知乎', '百度贴吧', 'NGA 玩家社区']);
    assert.ok(groups[0].querySelector('.side-group-head').classList.contains('has-active'));
    groups[1].querySelector('.side-group-head').click();
    assert.equal(store['beautify:ui-group-collapsed:video'], true);
    assert.ok(groups[1].querySelector('.side-group-body').hidden);

    e = load({ url: 'https://www.zhihu.com/', store });   // next page load, same storage
    groups = [...e.openPanel().querySelectorAll('.side-group')];
    assert.ok(groups[1].querySelector('.side-group-body').hidden);
    assert.ok(!groups[0].querySelector('.side-group-body').hidden);
});

test('sidebar class names do not collide with the rule-group classes', () => {
    const css = load().openPanel().querySelector('style').textContent;
    assert.ok(css.includes('.side-group-head'));
    for (const m of css.matchAll(/(^|[\s}])\.group-head[^{]*\{([^}]*)\}/g)) {
        assert.ok(!/cursor:pointer|background:transparent/.test(m[2]), '.group-head must only style the 美化/屏蔽 headers: ' + m[0]);
    }
});

test('panel: scope badges and live status on the current page', () => {
    const html = '<!doctype html><html><head></head><body><header class="AppHeader"></header><div class="Search-container"></div></body></html>';
    const e = load({ url: 'https://www.zhihu.com/search?q=a', html });
    const sr = e.openPanel();
    const row = sel => [...sr.querySelectorAll('.rule-row')].find(r => r.querySelector('.rule-selector').firstChild.textContent === sel);
    assert.equal(row('.CornerButtonsGroup').querySelector('.scope-badge').textContent, '全站');
    assert.equal(row('.ContentItem-actions').querySelector('.scope-badge').textContent, '黑名单 · 不含 搜索、专栏');
    assert.equal(row('header.AppHeader').querySelector('.rule-status').textContent, '生效 · 1');
    assert.equal(row('.ContentItem-actions').querySelector('.rule-status').textContent, '路径不符');
    sr.querySelector('.page-tab[data-page-id="search"]').click();
    assert.equal(row('.Search-container').querySelector('.rule-status').textContent, '生效 · 1');
    assert.equal(row('.Search-container').querySelector('.scope-badge'), null);   // page-bound: the tab already says it
    assert.match(sr.querySelector('.probe-bar').textContent, /\/search\?q=a.*搜索/);
});

test('toggle writes the same storage keys as earlier versions', () => {
    const e = load({ url: 'https://www.zhihu.com/search?q=a' });
    const site = e.t.sites.find(s => s.id === 'zhihu');
    const rule = site.rules.style.find(r => r.sel === '#SearchMain');
    assert.equal(rule.id, 'rule-9ts4t2');   // ids are fixed in rules/*.json and never derived from the selector
    e.t.Store.setRuleEnabled(site, rule, false);
    assert.equal(e.store['beautify:item:style:zhihu:rule-9ts4t2'], false);
});

test('rule data invariants', () => {
    const { t } = load();
    for (const site of t.sites) {
        const ids = new Set();
        for (const feature of ['style', 'block']) {
            for (const rule of site.rules[feature]) {
                assert.ok(!ids.has(rule.id), `${site.id}: duplicate id ${rule.id}`);
                ids.add(rule.id);
            }
        }
        const content = site.pages.filter(p => p.id !== 'global');
        const withMatch = content.filter(p => p.match).length;
        assert.ok(withMatch === 0 || withMatch === content.length, `${site.id}: either all pages or none must have a match`);
    }
});
