// script handlers: rules pure CSS cannot express. A handler is a factory returning { update(flags) },
// flags = { [ruleId]: boolean }. Register it in SCRIPT_HANDLERS; build.py checks data against these names.

// Zhihu: bind the fixed header's width to <body>'s real width (100vw includes the scrollbar and overflows).
// The matching css rule uses var(--beautify-content-width).
function createZhihuHeaderWidth() {
    const RULE_ID = 'zhihu-header-width';
    const WIDTH_VAR = '--beautify-content-width';
    let resizeObserver = null;
    let bodyWatcher = null;

    const updateWidth = () => {
        if (!document.body) return;
        const width = document.body.getBoundingClientRect().width;
        if (width > 0) document.documentElement.style.setProperty(WIDTH_VAR, width + 'px');
    };

    const attach = () => {
        if (!document.body) return false;
        if (!resizeObserver) {
            resizeObserver = new ResizeObserver(updateWidth);
            resizeObserver.observe(document.body);
        }
        updateWidth();
        return true;
    };

    const start = () => {
        if (attach() || bodyWatcher) return;
        // document-start 时 body 还没生成：等它出现再挂载
        bodyWatcher = new MutationObserver(() => {
            if (!attach()) return;
            bodyWatcher.disconnect();
            bodyWatcher = null;
        });
        bodyWatcher.observe(document.documentElement, { childList: true });
    };

    const stop = () => {
        if (resizeObserver) { resizeObserver.disconnect(); resizeObserver = null; }
        if (bodyWatcher) { bodyWatcher.disconnect(); bodyWatcher = null; }
        document.documentElement.style.removeProperty(WIDTH_VAR);
    };

    return { update: flags => (flags[RULE_ID] ? start() : stop()) };
}

/*
 * Bilibili 评论区（Shadow DOM，普通 CSS 无法穿透，只能用 JS 处理）
 *
 * #commentapp > bili-comments 的 shadowRoot
 *   ├─ #contents
 *   ├─ #feed > bili-comment-thread-renderer
 *   └─ #header > bili-comments-header-renderer 的 shadowRoot
 *        └─ #navbar、#commentbox、悬浮输入框
 *
 * 评论是懒加载、层层嵌套的自定义元素，所以用 MutationObserver 持续监听
 * 各层 shadowRoot，变化后在微任务里统一重新套用规则。
 */
function createBilibiliComments() {
    const RULE = {
        padding: 'bili-comment-content-padding',
        navbar: 'bili-comment-navbar-margin',
        goods: 'bili-goods-comments',
        footers: 'bili-comment-footers',
        input: 'bili-comment-input',
        floatingInput: 'bili-floating-comment-input',
    };
    const SHADOW_COMPONENTS = new Set([
        'bili-comments',
        'bili-comment-thread-renderer',
        'bili-comment-renderer',
        'bili-comment-replies-renderer',
        'bili-comment-reply-renderer',
        'bili-comments-header-renderer',
    ]);

    let flags = {};
    let installed = false;
    let applyScheduled = false;
    const rootObservers = new Map();    // shadowRoot → MutationObserver
    const pendingHosts = new Set();     // 已出现但 shadowRoot 还没挂上的组件
    const originalStyles = new WeakMap();

    /** 设置内联样式并记住原值；value 为 null 时还原。 */
    const setManagedStyle = (element, property, value) => {
        if (!element) return;
        let saved = originalStyles.get(element);

        if (value === null) {
            if (!saved?.has(property)) return;
            const original = saved.get(property);
            if (original.value) element.style.setProperty(property, original.value, original.priority);
            else element.style.removeProperty(property);
            saved.delete(property);
            if (!saved.size) originalStyles.delete(element);
            return;
        }

        if (!saved) {
            saved = new Map();
            originalStyles.set(element, saved);
        }
        if (!saved.has(property)) {
            saved.set(property, {
                value: element.style.getPropertyValue(property),
                priority: element.style.getPropertyPriority(property),
            });
        }
        if (
            element.style.getPropertyValue(property) !== value ||
            element.style.getPropertyPriority(property) !== 'important'
        ) {
            element.style.setProperty(property, value, 'important');
        }
    };

    const scheduleApply = () => {
        if (applyScheduled) return;
        applyScheduled = true;
        queueMicrotask(() => {
            applyScheduled = false;
            applyRules();
        });
    };

    const observeRoot = (shadowRoot, isHeader = false) => {
        if (rootObservers.has(shadowRoot)) return;
        const observer = new MutationObserver(scheduleApply);
        observer.observe(shadowRoot, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: isHeader
                ? ['class', 'style', 'hidden', 'aria-hidden']
                : ['data-type'],
        });
        rootObservers.set(shadowRoot, observer);
    };

    /** 遍历一条评论（含嵌套 shadowRoot）：隐藏操作栏，并标记商品评论。 */
    const scanThread = thread => {
        let hasGoods = false;
        const walk = node => {
            if (node.nodeType === Node.ELEMENT_NODE) {
                if (flags[RULE.goods] && node.matches('[data-type="goods"]')) hasGoods = true;

                const tag = node.localName;
                const shadowRoot = node.shadowRoot;
                if (shadowRoot) {
                    observeRoot(shadowRoot);
                    if (tag === 'bili-comment-renderer' || tag === 'bili-comment-reply-renderer') {
                        setManagedStyle(
                            shadowRoot.querySelector('#footer'),
                            'display',
                            flags[RULE.footers] ? 'none' : null
                        );
                    }
                    walk(shadowRoot);
                } else if (SHADOW_COMPONENTS.has(tag)) {
                    pendingHosts.add(node);
                }
            }
            for (const child of node.children || []) walk(child);
        };
        walk(thread);
        setManagedStyle(thread, 'display', flags[RULE.goods] && hasGoods ? 'none' : null);
    };

    const applyRules = () => {
        const commentsHost = document.querySelector('#commentapp > bili-comments');
        const root = commentsHost && commentsHost.shadowRoot;
        if (!root) {
            if (commentsHost) pendingHosts.add(commentsHost);
            return;
        }

        observeRoot(root);
        setManagedStyle(root.querySelector('#contents'), 'padding-top', flags[RULE.padding] ? '0px' : null);
        root.querySelectorAll('#feed > bili-comment-thread-renderer').forEach(scanThread);

        const headerHost = root.querySelector('#header > bili-comments-header-renderer');
        const headerRoot = headerHost && headerHost.shadowRoot;
        if (headerHost && !headerRoot) {
            pendingHosts.add(headerHost);
            return;
        }
        if (headerRoot) {
            observeRoot(headerRoot, true);
            setManagedStyle(headerRoot.querySelector('#navbar'), 'margin-bottom', flags[RULE.navbar] ? '0px' : null);
            setManagedStyle(headerRoot.querySelector('#commentbox'), 'display', flags[RULE.input] ? 'none' : null);
            setManagedStyle(
                headerRoot.querySelector('.bili-comments-bottom-fixed-wrapper'),
                'display',
                flags[RULE.floatingInput] ? 'none' : null
            );
        }
    };

    /** 首次启用时安装全部监听（只做一次）。 */
    const install = () => {
        const documentObserver = new MutationObserver(scheduleApply);
        documentObserver.observe(document, { childList: true, subtree: true });
        applyRules();

        // 组件刚创建时 shadowRoot 还没挂上，定时（仅页面可见时）补挂观察器
        const pendingTimer = window.setInterval(() => {
            if (document.visibilityState !== 'visible') return;
            let found = false;
            for (const pending of pendingHosts) {
                if (!pending.isConnected) pendingHosts.delete(pending);
                else if (pending.shadowRoot) {
                    pendingHosts.delete(pending);
                    observeRoot(pending.shadowRoot, pending.localName === 'bili-comments-header-renderer');
                    found = true;
                }
            }
            if (found) scheduleApply();
        }, 1000);

        window.addEventListener('pagehide', () => {
            window.clearInterval(pendingTimer);
            documentObserver.disconnect();
            rootObservers.forEach(observer => observer.disconnect());
            rootObservers.clear();
            pendingHosts.clear();
        }, { once: true });

        for (const name of SHADOW_COMPONENTS) {
            window.customElements.whenDefined(name).then(scheduleApply);
        }
    };

    return {
        update(nextFlags) {
            flags = nextFlags;
            if (installed) return scheduleApply();
            installed = true;
            install();
        },
    };
}


/*
 * X：隐藏时间线中标注为广告的推文。
 * 监听动态加载和文本变化；规则关闭时恢复元素原本的 display 样式。
 */
function createXHideAdPosts() {
    const RULE_ID = 'x-hide-ad-posts';
    const AD_TEXT = /来自[^]*的广告/;
    let observer = null;
    let enabled = false;
    const originalStyles = new Map();

    const restore = li => {
        const original = originalStyles.get(li);
        if (!original) return;
        if (original.value) li.style.setProperty('display', original.value, original.priority);
        else li.style.removeProperty('display');
        originalStyles.delete(li);
    };

    const scan = () => {
        if (!enabled) return;
        document.querySelectorAll('li[data-index]').forEach(li => {
            if (AD_TEXT.test(li.innerText || '')) {
                if (!originalStyles.has(li)) {
                    originalStyles.set(li, {
                        value: li.style.getPropertyValue('display'),
                        priority: li.style.getPropertyPriority('display'),
                    });
                }
                li.style.setProperty('display', 'none', 'important');
            } else {
                restore(li);
            }
        });

        // 清理已从页面移除的节点，避免长期 SPA 会话中持有无用引用。
        for (const [li] of originalStyles) {
            if (!li.isConnected) originalStyles.delete(li);
        }
    };

    const start = () => {
        if (observer) return;
        scan();
        observer = new MutationObserver(scan);
        const root = document.documentElement;
        if (root) observer.observe(root, {
            childList: true,
            subtree: true,
            characterData: true,
        });
    };

    const stop = () => {
        if (observer) {
            observer.disconnect();
            observer = null;
        }
        for (const [li, original] of originalStyles) {
            if (original.value) li.style.setProperty('display', original.value, original.priority);
            else li.style.removeProperty('display');
        }
        originalStyles.clear();
    };

    return {
        update(flags) {
            const nextEnabled = Boolean(flags[RULE_ID]);
            if (nextEnabled === enabled) return;
            enabled = nextEnabled;
            if (enabled) start();
            else stop();
        },
    };
}


/*
 * Zhihu: remove span.highlight-wrap wrappers while preserving their child nodes.
 * A comment marker keeps the original insertion point so disabling the rule can restore the spans.
 */
function createZhihuUnwrapHighlightWrap() {
    const RULE_ID = 'zhihu-unwrap-highlight-wrap';
    let enabled = false;
    let observer = null;
    let rootWatcher = null;
    let scanScheduled = false;
    const records = [];

    const unwrap = element => {
        const parent = element.parentNode;
        if (!parent) return;

        const marker = document.createComment('beautify:highlight-wrap');
        const children = Array.from(element.childNodes);
        parent.insertBefore(marker, element);
        for (const child of children) parent.insertBefore(child, element);
        parent.removeChild(element);

        records.push({ element, marker, children });
    };

    const scan = () => {
        if (!enabled || !document.documentElement) return;
        document.querySelectorAll('span.highlight-wrap').forEach(unwrap);
    };

    const scheduleScan = () => {
        if (!enabled || scanScheduled) return;
        scanScheduled = true;
        queueMicrotask(() => {
            scanScheduled = false;
            scan();
        });
    };

    const start = () => {
        if (observer) return;
        const root = document.documentElement;
        if (!root) {
            if (!rootWatcher) {
                rootWatcher = new MutationObserver(() => {
                    if (!document.documentElement) return;
                    rootWatcher.disconnect();
                    rootWatcher = null;
                    start();
                });
                rootWatcher.observe(document, { childList: true });
            }
            return;
        }

        observer = new MutationObserver(scheduleScan);
        observer.observe(root, { childList: true, subtree: true });
        scan();
    };

    const stop = () => {
        if (rootWatcher) {
            rootWatcher.disconnect();
            rootWatcher = null;
        }
        if (observer) {
            observer.disconnect();
            observer = null;
        }

        // Restore inner wrappers first, so nested .highlight-wrap spans retain their structure.
        for (let i = records.length - 1; i >= 0; i--) {
            const { element, marker, children } = records[i];
            const parent = marker.parentNode;
            if (!parent) continue;
            for (const child of children) {
                if (child.parentNode) element.appendChild(child);
            }
            parent.replaceChild(element, marker);
        }
        records.length = 0;
    };

    return {
        update(flags) {
            const nextEnabled = Boolean(flags[RULE_ID]);
            if (nextEnabled === enabled) return;
            enabled = nextEnabled;
            if (enabled) start();
            else stop();
        },
    };
}


/*
 * Zhihu: remove the icon and unwrap the entity-word anchor and its surrounding span.
 * Markers preserve exact insertion points so disabling the rule can restore the original DOM.
 */
function createZhihuUnwrapEntityWord() {
    const RULE_ID = 'zhihu-unwrap-entity-word';
    let enabled = false;
    let observer = null;
    let rootWatcher = null;
    let scheduled = false;
    const operations = [];

    const removeNode = node => {
        const parent = node.parentNode;
        if (!parent) return;
        const marker = document.createComment('beautify:entity-word-removed');
        parent.insertBefore(marker, node);
        parent.removeChild(node);
        operations.push({ type: 'removed', node, marker });
    };

    const unwrapNode = node => {
        const parent = node.parentNode;
        if (!parent) return;
        const marker = document.createComment('beautify:entity-word-unwrapped');
        const children = Array.from(node.childNodes);
        parent.insertBefore(marker, node);
        for (const child of children) parent.insertBefore(child, node);
        parent.removeChild(node);
        operations.push({ type: 'unwrapped', node, marker, children });
    };

    const scan = () => {
        if (!enabled || !document.documentElement) return;
        document.querySelectorAll('a.RichContent-EntityWord').forEach(anchor => {
            if (!anchor.isConnected) return;
            anchor.querySelectorAll('svg').forEach(removeNode);
            const wrapper = anchor.parentElement?.matches('span') ? anchor.parentElement : null;
            unwrapNode(anchor);
            if (wrapper?.isConnected) unwrapNode(wrapper);
        });
    };

    const scheduleScan = () => {
        if (!enabled || scheduled) return;
        scheduled = true;
        queueMicrotask(() => {
            scheduled = false;
            scan();
        });
    };

    const start = () => {
        if (observer) return;
        const root = document.documentElement;
        if (!root) {
            if (!rootWatcher) {
                rootWatcher = new MutationObserver(() => {
                    if (!document.documentElement) return;
                    rootWatcher.disconnect();
                    rootWatcher = null;
                    start();
                });
                rootWatcher.observe(document, { childList: true });
            }
            return;
        }
        observer = new MutationObserver(scheduleScan);
        observer.observe(root, { childList: true, subtree: true });
        scan();
    };

    const stop = () => {
        if (rootWatcher) {
            rootWatcher.disconnect();
            rootWatcher = null;
        }
        if (observer) {
            observer.disconnect();
            observer = null;
        }
        for (let i = operations.length - 1; i >= 0; i--) {
            const op = operations[i];
            const parent = op.marker.parentNode;
            if (!parent) continue;
            if (op.type === 'unwrapped') {
                for (const child of op.children) {
                    if (child.parentNode) op.node.appendChild(child);
                }
                parent.replaceChild(op.node, op.marker);
            } else {
                parent.replaceChild(op.node, op.marker);
            }
        }
        operations.length = 0;
    };

    return {
        update(flags) {
            const nextEnabled = Boolean(flags[RULE_ID]);
            if (nextEnabled === enabled) return;
            enabled = nextEnabled;
            if (enabled) start();
            else stop();
        },
    };
}

const SCRIPT_HANDLERS = {\n    'zhihu-unwrap-entity-word': createZhihuUnwrapEntityWord,
    'zhihu-unwrap-highlight-wrap': createZhihuUnwrapHighlightWrap,
    'x-hide-ad-posts': createXHideAdPosts,
    'zhihu-header-width': createZhihuHeaderWidth,
    'bilibili-comments': createBilibiliComments,
};
