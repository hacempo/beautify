// boot: register the menu entry (works on every listed site), then start the runtime on the current site.

let runtime = null;

GM_registerMenuCommand('设置', () => openSettingsPanel({
    sites,
    groups,
    currentSite,
    onSiteChange: site => { if (runtime?.site === site) runtime.refresh(); },
    onRoute: listener => runtime?.subscribe(listener),
}));

if (currentSite) runtime = startRuntime(currentSite);
