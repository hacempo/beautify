#!/usr/bin/env python3
"""Build dist/beautify.user.js from meta.json + rules/ + src/ (Python standard library only).

    python build.py                 validate everything, then write the userscript
    python build.py --check         validate only, write nothing
    python build.py --dev           use a timestamp as the patch number (local test builds)
    python build.py --version 9.1.0 force the full version string

Exit code is 1 if any validation error is found; nothing is written in that case.
See README.md for the rule schema that is enforced here.
"""
import argparse
import datetime
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent

GLOBAL_PAGE = "global"
SITE_KEYS = {"id", "name", "hosts", "legacyIds", "pages", "style", "block"}
PAGE_KEYS = {"id", "label", "match"}
RULE_KEYS = {"id", "page", "sel", "at", "what", "pos", "css", "hosts", "media", "off", "scope", "script", "title", "note"}
GROUP_KEYS = {"id", "name", "sites"}
STR_FIELDS = ("id", "page", "sel", "at", "what", "pos", "media", "script", "title")
BOOL_FIELDS = ("off", "note")
HOST_RE = re.compile(r"^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$")
SITE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
PAGE_ID_RE = re.compile(r"^[a-z][a-z0-9-]*$")
RULE_ID_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]*$")


class Report:
    def __init__(self):
        self.errors, self.warnings = [], []

    def error(self, where, message):
        self.errors.append(f"{where}: {message}")

    def warn(self, where, message):
        self.warnings.append(f"{where}: {message}")


def load_json(path, report):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        report.error(str(path.relative_to(ROOT)), "文件不存在")
    except json.JSONDecodeError as exc:
        report.error(str(path.relative_to(ROOT)), f"JSON 语法错误：{exc}")
    return None


def host_covers(host, domain):
    return host == domain or host.endswith("." + domain)


# ───────────────────────── validation ─────────────────────────

def script_handler_names():
    text = (ROOT / "src" / "50-script-handlers.js").read_text(encoding="utf-8")
    block = re.search(r"const SCRIPT_HANDLERS = \{(.*?)\n\};", text, re.S)
    return set(re.findall(r"^\s*'([^']+)'\s*:", block.group(1), re.M)) if block else set()


def check_keys(obj, allowed, where, report):
    for key in obj:
        if key not in allowed:
            report.error(where, f'未知字段 "{key}"（拼写错误？允许的字段：{", ".join(sorted(allowed))}）')


def is_str_list(value):
    return isinstance(value, list) and value and all(isinstance(v, str) and v for v in value)


def validate_site(site, filename, handlers, report):
    where = f"rules/sites/{filename}"
    if not isinstance(site, dict):
        report.error(where, "站点必须是 JSON 对象")
        return
    check_keys(site, SITE_KEYS, where, report)

    sid = site.get("id")
    if not isinstance(sid, str) or not SITE_ID_RE.match(sid):
        report.error(where, "id 必须是小写字母 / 数字 / 连字符")
    elif filename != sid + ".json":
        report.error(where, f'文件名必须是 "{sid}.json"')
    if not isinstance(site.get("name"), str) or not site.get("name"):
        report.error(where, "缺少 name")

    hosts = site.get("hosts")
    if not is_str_list(hosts) or not all(HOST_RE.match(h) for h in hosts):
        report.error(where, "hosts 必须是小写主机名的非空数组（不带 http:// 和路径）")
        hosts = []
    legacy = site.get("legacyIds")
    if legacy is not None and not is_str_list(legacy):
        report.error(where, "legacyIds 必须是字符串数组")

    # pages
    pages = site.get("pages")
    page_defs = {}
    if not isinstance(pages, list):
        report.error(where, "pages 必须是数组（只列出普通页面；global 内置，不要写）")
        pages = []
    for i, page in enumerate(pages):
        pwhere = f"{where} pages[{i}]"
        if not isinstance(page, dict):
            report.error(pwhere, "页面必须是对象")
            continue
        check_keys(page, PAGE_KEYS, pwhere, report)
        pid = page.get("id")
        if not isinstance(pid, str) or not PAGE_ID_RE.match(pid):
            report.error(pwhere, "id 必须是小写字母开头的字母 / 数字 / 连字符")
            continue
        if pid == GLOBAL_PAGE:
            report.error(pwhere, '"global"（全站）是内置页面，不要在 pages 里声明')
            continue
        if pid in page_defs:
            report.error(pwhere, f'页面 id "{pid}" 重复')
            continue
        if not isinstance(page.get("label"), str) or not page.get("label"):
            report.error(pwhere, "缺少 label（页签名）")
        match = page.get("match")
        if match is not None:
            if not isinstance(match, str) or not match:
                report.error(pwhere, "match 必须是非空的正则字符串")
            elif not match.startswith("^"):
                report.error(pwhere, "match 必须以 ^ 开头，把域名锚定住")
            elif hosts and not any(h.replace(".", r"\.") in match for h in hosts):
                report.error(pwhere, f"match 里没有出现本站点的任何 host（{', '.join(hosts)}）——域名写错了？")
        page_defs[pid] = page
    with_match = [p for p in page_defs.values() if p.get("match")]
    if with_match and len(with_match) != len(page_defs):
        missing = [pid for pid, p in page_defs.items() if not p.get("match")]
        report.error(where, f"要么所有页面都写 match，要么都不写；这些页面缺 match：{', '.join(missing)}")
    if len(page_defs) >= 2 and not with_match:
        report.warn(where, "有多个页面但都没有 match：页面规则没有地址约束")

    # rules
    seen_ids = {}
    used_pages = set()
    for feature in ("style", "block"):
        rules = site.get(feature, [])
        if not isinstance(rules, list):
            report.error(where, f"{feature} 必须是数组")
            continue
        for i, rule in enumerate(rules):
            rwhere = f"{where} {feature}[{i}]"
            if isinstance(rule, dict) and isinstance(rule.get("sel"), str):
                rwhere += f" ({rule['sel'][:40]})"
            validate_rule(rule, feature, rwhere, hosts, page_defs, handlers, seen_ids, used_pages, report)
    for pid in page_defs:
        if pid not in used_pages:
            report.warn(where, f'页面 "{pid}" 没有任何规则')


def validate_rule(rule, feature, where, site_hosts, page_defs, handlers, seen_ids, used_pages, report):
    if not isinstance(rule, dict):
        report.error(where, "规则必须是对象")
        return
    check_keys(rule, RULE_KEYS, where, report)
    for key in STR_FIELDS:
        if key in rule and not isinstance(rule[key], str):
            report.error(where, f"{key} 必须是字符串")
    for key in BOOL_FIELDS:
        if key in rule and not isinstance(rule[key], bool):
            report.error(where, f"{key} 必须是 true / false")

    rid = rule.get("id")
    if not isinstance(rid, str) or not RULE_ID_RE.match(rid):
        report.error(where, "缺少 id，或 id 含有非法字符（只允许字母 / 数字 / _ / -）")
    elif rid in seen_ids:
        report.error(where, f'id "{rid}" 与 {seen_ids[rid]} 重复')
    else:
        seen_ids[rid] = where.split(" (")[0]

    if not rule.get("sel"):
        report.error(where, "缺少 sel")

    page = rule.get("page")
    if page is None:
        report.error(where, f'缺少 page（"{GLOBAL_PAGE}" 表示全站，或填 pages 里的页面 id）')
    elif page != GLOBAL_PAGE and page not in page_defs:
        report.error(where, f'page "{page}" 不在本站点的 pages 里')
    else:
        used_pages.add(page)

    is_script = "script" in rule
    if is_script:
        if rule["script"] not in handlers:
            report.error(where, f'script "{rule["script"]}" 没有对应的处理器（src/50-script-handlers.js 里登记过吗？）')
        if not rule.get("title"):
            report.error(where, "script 规则必须写 title")
        if rule.get("note"):
            report.error(where, "script 与 note 不能同时写")
    elif "title" in rule:
        report.error(where, "title 只用于 script 规则（普通规则的名称就是 sel）")

    css = rule.get("css")
    if feature == "style" and not is_script and not rule.get("note"):
        if not isinstance(css, dict) or not css:
            report.error(where, "style 规则必须有非空的 css 对象")
        else:
            for prop, value in css.items():
                if not isinstance(value, str) or not value:
                    report.error(where, f'css["{prop}"] 的值必须是非空字符串')
    elif css is not None and feature == "block":
        report.error(where, "block 规则不需要 css")

    hosts = rule.get("hosts")
    if hosts is not None:
        if not is_str_list(hosts):
            report.error(where, "hosts 必须是非空的字符串数组")
        elif site_hosts:
            for h in hosts:
                if not any(host_covers(h, d) for d in site_hosts):
                    report.error(where, f'hosts "{h}" 不属于本站点的 hosts，这条规则永远不会生效')
            covers_all = all(any(host_covers(d, h) for h in hosts) for d in site_hosts)
            if covers_all and all(any(host_covers(h, d) for d in site_hosts) for h in hosts):
                report.error(where, "hosts 与站点 hosts 等价，是冗余字段，请删除（只有比站点更窄时才写）")

    scope = rule.get("scope")
    if scope is not None:
        if page != GLOBAL_PAGE:
            report.error(where, "scope 只能用在 page 为 global 的规则上（页面规则已由 page 自动限定在该页面）")
        if not isinstance(scope, dict):
            report.error(where, "scope 必须是 { only: [...] } 或 { except: [...] }")
        else:
            check_keys(scope, {"only", "except"}, where + " scope", report)
            modes = [m for m in ("only", "except") if m in scope]
            if len(modes) != 1:
                report.error(where, "scope 必须且只能写 only（白名单）或 except（黑名单）之一")
            elif not is_str_list(scope[modes[0]]) or len(set(scope[modes[0]])) != len(scope[modes[0]]):
                report.error(where, f"scope.{modes[0]} 必须是非空、无重复的页面 id 数组")
            else:
                for pid in scope[modes[0]]:
                    if pid not in page_defs:
                        report.error(where, f'scope 引用了不存在的页面 "{pid}"')
                    elif not page_defs[pid].get("match"):
                        report.error(where, f'scope 引用的页面 "{pid}" 没有 match，无法判断地址')


def validate_groups(groups, site_ids, report):
    where = "rules/_groups.json"
    if not isinstance(groups, list) or not groups:
        report.error(where, "必须是非空数组")
        return
    placed, group_ids = {}, set()
    for i, group in enumerate(groups):
        gwhere = f"{where}[{i}]"
        if not isinstance(group, dict):
            report.error(gwhere, "分组必须是对象")
            continue
        check_keys(group, GROUP_KEYS, gwhere, report)
        gid = group.get("id")
        if not isinstance(gid, str) or not gid:
            report.error(gwhere, "缺少 id")
        elif gid in group_ids:
            report.error(gwhere, f'分组 id "{gid}" 重复')
        else:
            group_ids.add(gid)
        if not isinstance(group.get("name"), str) or not group.get("name"):
            report.error(gwhere, "缺少 name")
        if not is_str_list(group.get("sites")):
            report.error(gwhere, "sites 必须是非空的站点 id 数组")
            continue
        for sid in group["sites"]:
            if sid not in site_ids:
                report.error(gwhere, f'站点 "{sid}" 不存在（rules/sites/{sid}.json）')
            elif sid in placed:
                report.error(gwhere, f'站点 "{sid}" 同时出现在多个分组里')
            else:
                placed[sid] = gid
    for sid in sorted(site_ids - set(placed)):
        report.error(where, f'站点 "{sid}" 没有加入任何分组')


def validate_hosts_across_sites(sites, report):
    owners = {}
    for site in sites:
        for h in site["hosts"]:
            for other_host, other_id in owners.items():
                if host_covers(h, other_host) or host_covers(other_host, h):
                    report.error(f"rules/sites/{site['id']}.json", f'host "{h}" 与站点 "{other_id}" 的 host "{other_host}" 重叠，无法判断页面属于哪个站点')
            owners[h] = site["id"]
    for site in sites:
        for legacy in site.get("legacyIds", []):
            if legacy in {s["id"] for s in sites}:
                report.error(f"rules/sites/{site['id']}.json", f'legacyIds 里的 "{legacy}" 是现有站点的 id')


def check_regexes_with_node(sites, report):
    """Compile every page regex with the real JS engine when node is available; otherwise use Python's re."""
    patterns = [[f"{s['id']}/{p['id']}", p["match"]] for s in sites for p in s["pages"] if p.get("match")]
    node = shutil.which("node")
    if node and patterns:
        script = "const l=JSON.parse(require('fs').readFileSync(0,'utf8'));for(const [w,p] of l){try{new RegExp(p)}catch(e){console.log(w+'\\t'+e.message);process.exitCode=1}}"
        proc = subprocess.run([node, "-e", script], input=json.dumps(patterns), capture_output=True, text=True)
        for line in proc.stdout.splitlines():
            where, _, message = line.partition("\t")
            report.error(f"正则 {where}", f"JavaScript 无法编译：{message}")
        return "node"
    for where, pattern in patterns:
        try:
            re.compile(pattern)
        except re.error as exc:
            report.error(f"正则 {where}", f"无法编译：{exc}")
    return "python"


# ───────────────────────── generation ─────────────────────────

def git(*args):
    return subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()


def make_version(meta, args):
    if args.version:
        return args.version
    patch = None
    if not args.dev:
        try:
            count = int(git("rev-list", "--count", "HEAD", "--", "rules", "src", "meta.json", "build.py"))
            patch = str(count) if count > 0 else None
        except (OSError, subprocess.CalledProcessError, ValueError):
            patch = None
    if patch is None:
        patch = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%d%H%M")
    return f"{meta['version']}.{patch}"


def raw_url(meta):
    try:
        prefix = git("rev-parse", "--show-prefix")
    except (OSError, subprocess.CalledProcessError):
        prefix = ""
    return f"https://raw.githubusercontent.com/{meta['repo']}/{meta['branch']}/{prefix}{meta['output']}"


def make_header(meta, version, sites):
    rows = [
        ("name", meta["name"]),
        ("namespace", meta["namespace"]),
        ("version", version),
        ("description", meta["description"]),
    ]
    seen = set()
    for site in sites:
        for h in site["hosts"]:
            for pattern in (f"*://{h}/*", f"*://*.{h}/*"):
                if pattern not in seen:
                    seen.add(pattern)
                    rows.append(("match", pattern))
    url = f"{raw_url(meta)}?v={version}"
    rows += [("updateURL", url), ("downloadURL", url), ("run-at", meta["run_at"])]
    if meta.get("noframes"):
        rows.append(("noframes", ""))
    rows += [("grant", g) for g in meta["grants"]]
    lines = ["// ==UserScript=="]
    lines += [f"// @{key:<12} {value}".rstrip() for key, value in rows]
    lines.append("// ==/UserScript==")
    return "\n".join(lines)


def js_json(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")


def assemble(meta, version, groups, sites):
    order = {sid: i for i, sid in enumerate(sid for g in groups for sid in g["sites"])}
    ordered = sorted(sites, key=lambda s: order[s["id"]])
    data = {"groups": groups, "sites": ordered}
    parts = [
        make_header(meta, version, ordered),
        "",
        "// Generated by build.py from meta.json, rules/ and src/. Do not edit this file; edit the sources.",
        "(function () {",
        "'use strict';",
        "",
        f"const DATA = {js_json(data)};",
        f"const PANEL_CSS = {js_json((ROOT / 'src' / 'panel.css').read_text(encoding='utf-8'))};",
        "",
    ]
    for path in sorted((ROOT / "src").glob("*.js")):
        parts.append(f"// ───── src/{path.name} ─────")
        parts.append(path.read_text(encoding="utf-8").rstrip("\n"))
        parts.append("")
    parts.append("})();")
    return "\n".join(parts) + "\n"


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--check", action="store_true", help="only validate")
    parser.add_argument("--dev", action="store_true", help="timestamp patch number")
    parser.add_argument("--version", help="full version string, e.g. 9.1.0")
    args = parser.parse_args()

    report = Report()
    meta = load_json(ROOT / "meta.json", report)
    groups = load_json(ROOT / "rules" / "_groups.json", report)
    if meta is not None:
        for key in ("name", "namespace", "description", "version", "run_at", "grants", "repo", "branch", "output"):
            if key not in meta:
                report.error("meta.json", f"缺少 {key}")
        if not re.match(r"^\d+\.\d+$", str(meta.get("version", ""))):
            report.error("meta.json", 'version 只写主.次（如 "9.0"），补丁号由构建自动生成')

    handlers = script_handler_names()
    sites = []
    for path in sorted((ROOT / "rules" / "sites").glob("*.json")):
        site = load_json(path, report)
        if site is not None:
            validate_site(site, path.name, handlers, report)
            if isinstance(site, dict) and isinstance(site.get("id"), str) and is_str_list(site.get("hosts")):
                sites.append(site)
    if not sites:
        report.error("rules/sites", "没有找到任何站点文件")
    if groups is not None:
        validate_groups(groups, {s["id"] for s in sites}, report)
    validate_hosts_across_sites(sites, report)
    engine = check_regexes_with_node(sites, report)

    for line in report.warnings:
        print("WARN ", line)
    if report.errors:
        for line in report.errors:
            print("ERROR", line)
        print(f"\n校验失败：{len(report.errors)} 个错误，未生成文件。")
        return 1
    print(f"校验通过：{len(sites)} 个站点，{sum(len(s.get('style', [])) + len(s.get('block', [])) for s in sites)} 条规则"
          f"（正则由 {engine} 检查，{len(report.warnings)} 条提示）")
    if args.check:
        return 0

    version = make_version(meta, args)
    output = ROOT / meta["output"]
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(assemble(meta, version, groups, sites), encoding="utf-8", newline="\n")

    node = shutil.which("node")
    if node:
        proc = subprocess.run([node, "--check", str(output)], capture_output=True, text=True)
        if proc.returncode != 0:
            print(proc.stderr)
            print("ERROR 生成的脚本有 JavaScript 语法错误（见上）。")
            return 1
    print(f"已生成 {meta['output']}  v{version}  ({output.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
