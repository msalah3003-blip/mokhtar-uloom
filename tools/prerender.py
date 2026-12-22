#!/usr/bin/env python3
"""Pre-render what the browser builds, so a crawler that runs no JavaScript sees it.

The pages build their lesson list and their sample worksheet in the browser from
assets/content.js and assets/app.js, so the served HTML carried about 250 words.
This runs the site's own generator through node and writes the same markup into
the page between markers. The browser still rebuilds it on load, so nothing about
the live experience changes; the HTML just carries the content too.

    python3 tools/prerender.py

Idempotent: it rewrites only what sits between the markers.
"""
import html
import json
import pathlib
import re
import subprocess

ROOT = pathlib.Path(__file__).resolve().parent.parent
START = "<!-- prerender:start -->"
END = "<!-- prerender:end -->"

NODE = r"""
const fs = require('fs');
global.window = {};
eval(fs.readFileSync('assets/content.js', 'utf8'));
eval(fs.readFileSync('assets/app.js', 'utf8'));
const U = global.window.U, C = global.window.CONTENT;
const ORD = {'١':'الأول','٢':'الثاني','٣':'الثالث','٤':'الرابع','٥':'الخامس','٦':'السادس','٧':'السابع','٨':'الثامن','٩':'التاسع'};
function numLabel(n) { const m = String(n || '').split('-'); return (m.length === 2 && ORD[m[1]]) ? ('الدرس ' + m[0] + ' من الفصل ' + ORD[m[1]]) : String(n || ''); }
const list = C.lessons.map(function (L) {
  const live = L.status === 'live';
  const right = live
    ? '<a class="btn sm" href="lesson.html?l=' + L.id + '">افتح المولّد</a>'
    : '<span class="chip review">الدرس ده لسه بيتُراجع</span>';
  return '<li><div><div class="t">' + numLabel(L.num) + ' — ' + L.title + '</div>' +
    '<div class="m">' + L.chapter + ' · صفحة ' + L.bookPages.join('، ') + ' · ' + L.items.length + ' سؤال جاهز</div></div>' +
    '<div>' + right + '</div></li>';
}).join('');
const sample = U.render({ lesson: C.lessons[0].id, type: 'ws', n: 6, level: 2, seed: 20261216, header: false, key: false });
const lessons = {};
C.lessons.forEach(function (L) {
  lessons[L.id] = {
    crumb: 'الصف ' + L.grade + ' · الترم ' + L.term + ' · ' + L.chapter,
    title: numLabel(L.num) + ' — ' + L.title.replace(/[<>&]/g, ''),
    source: 'المصدر: ' + C.meta.book + ' · صفحة ' + L.bookPages.join('، ') +
      ' · <a href="' + C.meta.url + '" target="_blank" rel="noopener">الكتاب نفسه (PDF)</a>',
    sheet: U.render({ lesson: L.id, type: 'ws', n: 8, level: 2, seed: 20261216, header: false, key: true })
  };
});
process.stdout.write(JSON.stringify({ list: list, sample: sample, lessons: lessons }));
"""


def fill(text, pattern, block):
    """Replace the inner HTML of the element matching pattern with markers + block."""
    m = re.search(pattern, text, re.S)
    if not m:
        return text, False
    return text[:m.start(1)] + START + block + END + text[m.end(1):], True


def main():
    data = json.loads(subprocess.check_output(["node", "-e", NODE], cwd=str(ROOT)))

    idx = ROOT / "index.html"
    text = idx.read_text(encoding="utf-8")
    text, ok1 = fill(text, r'<ul[^>]*id="lesson-list"[^>]*>(.*?)</ul>', data["list"])
    text, ok2 = fill(text, r'<div[^>]*id="sample"[^>]*>(.*?)</div>', data["sample"])
    if not (ok1 and ok2):
        raise SystemExit("lesson-list or sample not found in index.html")
    idx.write_text(text, encoding="utf-8")
    print("index.html: %d lessons, sample %d bytes" % (len(data["lessons"]), len(data["sample"])))

    pages = 0
    for page in sorted(ROOT.glob("g4-t1-l*.html")):
        lid = page.stem
        L = data["lessons"].get(lid)
        if not L:
            print("  skip %s (no lesson data)" % page.name)
            continue
        t = page.read_text(encoding="utf-8")
        t = re.sub(r'(<[^>]*id="crumb"[^>]*>)(.*?)(</)', lambda m: m.group(1) + L["crumb"] + m.group(3), t, count=1, flags=re.S)
        t = re.sub(r'(<[^>]*id="lesson-title"[^>]*>)(.*?)(</)', lambda m: m.group(1) + L["title"] + m.group(3), t, count=1, flags=re.S)
        t = re.sub(r'(<[^>]*id="lesson-source"[^>]*>)(.*?)(</)', lambda m: m.group(1) + L["source"] + m.group(3), t, count=1, flags=re.S)
        t, ok = fill(t, r'<div[^>]*id="print-root"[^>]*>(.*?)</div>', L["sheet"])
        page.write_text(t, encoding="utf-8")
        pages += 1
    print("lesson pages: %d written" % pages)


if __name__ == "__main__":
    main()
