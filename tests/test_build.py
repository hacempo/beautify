"""Build-time validation tests (stdlib unittest). Run: python -m unittest discover tests -v"""
import json
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


class BuildValidation(unittest.TestCase):
    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp())
        for name in ("build.py", "meta.json", "rules", "src"):
            src = ROOT / name
            (shutil.copytree if src.is_dir() else shutil.copy)(src, self.tmp / name)

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def site(self, sid):
        return self.tmp / "rules" / "sites" / f"{sid}.json"

    def mutate(self, sid, fn):
        path = self.site(sid)
        data = json.loads(path.read_text(encoding="utf-8"))
        fn(data)
        path.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")

    def run_check(self):
        proc = subprocess.run([sys.executable, "build.py", "--check"], cwd=self.tmp, capture_output=True, text=True)
        return proc.returncode, proc.stdout + proc.stderr

    def assert_fails(self, text):
        code, out = self.run_check()
        self.assertEqual(code, 1, out)
        self.assertIn(text, out)

    def test_baseline_passes(self):
        code, out = self.run_check()
        self.assertEqual(code, 0, out)

    def test_unknown_rule_key(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"path": ["/x"]}))
        self.assert_fails('未知字段 "path"')

    def test_missing_id(self):
        self.mutate("tieba", lambda d: d["block"][0].pop("id"))
        self.assert_fails("缺少 id")

    def test_duplicate_id(self):
        self.mutate("tieba", lambda d: d["block"][1].update({"id": d["block"][0]["id"]}))
        self.assert_fails("重复")

    def test_missing_page(self):
        self.mutate("tieba", lambda d: d["block"][0].pop("page"))
        self.assert_fails("缺少 page")

    def test_unknown_page(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"page": "nope"}))
        self.assert_fails('page "nope" 不在本站点的 pages 里')

    def test_scope_only_on_global_rules(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"scope": {"only": ["home"]}}))
        self.assert_fails("scope 只能用在 page 为 global 的规则上")

    def test_scope_needs_both_modes_exclusive(self):
        self.mutate("southplus", lambda d: d["block"][0].update({"scope": {"only": ["tea"], "except": ["post"]}}))
        self.assert_fails("只能写 only")

    def test_scope_unknown_page(self):
        self.mutate("southplus", lambda d: d["block"][0].update({"scope": {"only": ["ghost"]}}))
        self.assert_fails('scope 引用了不存在的页面 "ghost"')

    def test_unanchored_regex(self):
        self.mutate("tieba", lambda d: d["pages"][0].update({"match": "tieba\\.baidu\\.com/x"}))
        self.assert_fails("必须以 ^ 开头")

    def test_bad_regex(self):
        self.mutate("tieba", lambda d: d["pages"][0].update({"match": "^tieba\\.baidu\\.com/(unclosed"}))
        self.assert_fails("tieba/home")

    def test_regex_without_site_host(self):
        self.mutate("tieba", lambda d: d["pages"][0].update({"match": "^other\\.example/"}))
        self.assert_fails("没有出现本站点的任何 host")

    def test_mixed_match_and_no_match(self):
        self.mutate("tieba", lambda d: d["pages"][1].pop("match"))
        self.assert_fails("要么所有页面都写 match")

    def test_unknown_script_handler(self):
        self.mutate("zhihu", lambda d: next(r for r in d["style"] if r.get("script")).update({"script": "nope"}))
        self.assert_fails('script "nope" 没有对应的处理器')

    def test_script_needs_title(self):
        self.mutate("zhihu", lambda d: next(r for r in d["style"] if r.get("script")).pop("title"))
        self.assert_fails("script 规则必须写 title")

    def test_title_only_for_scripts(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"title": "x"}))
        self.assert_fails("title 只用于 script 规则")

    def test_redundant_hosts(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"hosts": ["tieba.baidu.com"]}))
        self.assert_fails("冗余字段")

    def test_hosts_outside_site(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"hosts": ["example.com"]}))
        self.assert_fails("不属于本站点的 hosts")

    def test_block_with_css(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"css": {"color": "red"}}))
        self.assert_fails("block 规则不需要 css")

    def test_style_without_css(self):
        self.mutate("tieba", lambda d: d["style"][0].pop("css"))
        self.assert_fails("style 规则必须有非空的 css")

    def test_legacy_fields_rejected(self):
        self.mutate("tieba", lambda d: d["block"][0].update({"paths": ["/p"]}))
        self.assert_fails('未知字段 "paths"')

    def test_site_missing_from_groups(self):
        path = self.tmp / "rules" / "_groups.json"
        groups = json.loads(path.read_text(encoding="utf-8"))
        groups[0]["sites"].remove("zhihu")
        path.write_text(json.dumps(groups), encoding="utf-8")
        self.assert_fails('站点 "zhihu" 没有加入任何分组')

    def test_filename_must_match_id(self):
        self.site("tieba").rename(self.site("tieba2"))
        self.assert_fails("文件名必须是")


if __name__ == "__main__":
    unittest.main()
