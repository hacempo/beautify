// core: shared constants. `DATA` (rules) and `PANEL_CSS` are injected by build.py above this file.

const SCRIPT_VERSION = typeof GM_info !== 'undefined' ? GM_info.script.version : 'dev';

const FEATURES = [
    { key: 'style', label: '美化' },
    { key: 'block', label: '屏蔽' },
];
const GLOBAL_PAGE = 'global';
const GLOBAL_LABEL = '全站';
const DEFAULT_WHAT = {
    style: '让该区域更充分利用页面空间，减少不必要的布局限制。',
    block: '屏蔽该元素',
};

const host = location.hostname.toLowerCase();
const warn = message => console.warn('[beautify] ' + message);
