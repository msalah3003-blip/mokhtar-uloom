/* مختبر العلوم — generator, checks, rendering. No framework, no network, no storage
   beyond the URL hash and (optionally) the last chosen grade in localStorage. */
(function () {
  var U = {};

  /* ---------------- checks ---------------- */
  U.validate = function (content) {
    var errors = [], warnings = [], seenIds = {}, seenItems = {};
    if (!content || !content.meta || !content.meta.url) errors.push('البيانات ناقصة: مفيش مرجع للكتاب.');
    (content.lessons || []).forEach(function (L) {
      var tag = (L.num || L.id) + ' ' + (L.title || '');
      if (seenIds[L.id]) errors.push('معرّف درس مكرر: ' + L.id);
      seenIds[L.id] = 1;
      if (!L.title) errors.push(tag + ': مفيش عنوان درس.');
      if (!L.bookPages || !L.bookPages.length) errors.push(tag + ': مفيش أرقام صفحات.');
      if (!L.filmUrl) warnings.push(tag + ': مفيش فيديو للدرس، فالكود مش بيتطبع (وده مقصود لحد ما الفيلم يتعمل).');
      if ((L.facts || []).length < 4) errors.push(tag + ': حقائق أقل من 4.');
      if ((L.items || []).length < 8) errors.push(tag + ': أسئلة أقل من 8.');
      var levels = {};
      (L.facts || []).forEach(function (f, i) {
        if (!f.t) errors.push(tag + ': حقيقة ' + (i + 1) + ' فاضية.');
        if (L.bookPages.indexOf(f.page) === -1) errors.push(tag + ': حقيقة ' + (i + 1) + ' مذكورة على صفحة ' + f.page + ' مش من صفحات الدرس.');
      });
      (L.items || []).forEach(function (it, i) {
        var itag = tag + ' / سؤال ' + (it.id || i + 1);
        if (seenItems[it.id]) errors.push('معرّف سؤال مكرر: ' + it.id);
        seenItems[it.id] = 1;
        if (!it.stem) errors.push(itag + ': مفيش نص سؤال.');
        if (!it.options || it.options.length < 2) errors.push(itag + ': أقل من اختيارين.');
        var norm = (it.options || []).map(function (o) { return String(o).trim().replace(/\s+/g, ' '); });
        if (norm.length !== new Set(norm).size) errors.push(itag + ': اختيارات مكررة.');
        if (typeof it.answer !== 'number' || it.answer < 0 || it.answer >= norm.length) errors.push(itag + ': الإجابة الصح مش محددة صح.');
        if (!it.knows) errors.push(itag + ': مفيش بند «اللي لازم يعرفه التلميذ».');
        if (L.bookPages.indexOf(it.page) === -1) errors.push(itag + ': الصفحة ' + it.page + ' مش من صفحات الدرس.');
        if (it.type === 'tf' && norm.length !== 2) errors.push(itag + ': سؤال صح/خطأ لازم يكون اختيارين.');
        levels[it.level] = (levels[it.level] || 0) + 1;
      });
      [1, 2, 3].forEach(function (lv) { if (!levels[lv]) errors.push(tag + ': مفيش ولا سؤال في المستوى ' + lv + '.'); });
    });
    return { ok: errors.length === 0, errors: errors, warnings: warnings };
  };

  U.lesson = function (id) {
    var found = null;
    (window.CONTENT.lessons || []).forEach(function (L) { if (L.id === id) found = L; });
    return found;
  };

  /* ---------------- deterministic randomness ---------------- */
  U.hashSeed = function (str) {
    var h = 2166136261;
    for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  };
  function rng(seed) {
    var s = seed >>> 0;
    return function () {
      s += 0x6D2B79F5;
      var t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffle(arr, rand) {
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(rand() * (i + 1)); var t = a[i]; a[i] = a[j]; a[j] = t; }
    return a;
  }

  /* ---------------- item selection ---------------- */
  /* level: 1 = تأسيسي, 2 = متوسط (يشمل 1), 3 = تحدٍّ (يشمل الكل) */
  U.pick = function (lesson, opts) {
    var rand = rng(opts.seed);
    var pool = lesson.items.filter(function (it) { return it.level <= opts.level; });
    var chosen = shuffle(pool, rand).slice(0, Math.min(opts.n, pool.length));
    // order: easiest first, then by level, then shuffled inside the level
    chosen.sort(function (a, b) { return a.level - b.level; });
    var byLevel = {};
    chosen.forEach(function (it) { (byLevel[it.level] = byLevel[it.level] || []).push(it); });
    var out = [];
    [1, 2, 3].forEach(function (lv) {
      if (byLevel[lv]) out = out.concat(shuffle(byLevel[lv], rand));
    });
    // shuffle options per item, remember where the right one landed
    return out.map(function (it) {
      var idx = it.options.map(function (_, i) { return i; });
      var order = shuffle(idx, rand);
      var options = order.map(function (i) { return it.options[i]; });
      return { ref: it, options: options, answer: order.indexOf(it.answer) };
    });
  };

  /* ---------------- QR ---------------- */
  U.qrSvg = function (url) {
    try {
      var qr = window.qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      var svg = qr.createSvgTag({ cellSize: 4, margin: 0 });
      return svg.replace('<svg ', '<svg class="qr" ');
    } catch (e) { return ''; }
  };

  /* ---------------- sheet rendering ---------------- */
  var TYPES = {
    ws: { name: 'ورقة عمل', instruction: 'اقرأ كل سؤال واختر الإجابة الصحيحة، ثم ضع علامة في المربع.' },
    fold: { name: 'مطوية', instruction: 'اقصص على الخطوط المتصلة، واطوِ على الخطوط المتقطعة، وأجب قبل فتح الطية.' },
    poster: { name: 'ملصق تعليمي', instruction: '' }
  };
  U.TYPES = TYPES;

  function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function sheetCode(lesson, type, seed) { return lesson.id + '-' + type + '-' + String(seed).slice(-4); }

  function head(lesson, type, opts) {
    var date = new Date();
    var d = date.getFullYear() + '/' + String(date.getMonth() + 1).padStart(2, '0') + '/' + String(date.getDate()).padStart(2, '0');
    var h = '';
    if (opts.header) {
      h += '<div class="sh-meta">' +
        '<span>المدرسة: ................................</span>' +
        '<span>الاسم: ................................</span>' +
        '<span>الصف: ....................</span>' +
        '<span>التاريخ: ' + d + '</span>' +
        '</div>';
    }
    h += '<div class="sh-title">' +
      '<span class="sh-type">' + TYPES[type].name + '</span>' +
      '<h1>' + esc(lesson.title) + '</h1>' +
      '<div class="sh-sub">' + esc(lesson.chapter) + ' · ' + numWords(lesson.num) + ' · صفحة ' + lesson.bookPages.join('، ') + ' من كتاب الوزارة</div>' +
      '</div>';
    if (TYPES[type].instruction) h += '<p class="sh-instr">' + TYPES[type].instruction + '</p>';
    return h;
  }

  function foot(lesson, type, opts, seed) {
    var qr = (opts.qr !== false && lesson.filmUrl) ? U.qrSvg(lesson.filmUrl) : '';
    return '<div class="sh-foot">' +
      (qr ? '<div class="sh-qr">' + qr + '<span>فيديو الشرح</span></div>' : '') +
      '<div class="sh-foot-txt">' +
      '<b>مختبر العلوم</b> · ' + numWords(lesson.num) + ' · ' + esc(lesson.title) + '<br>' +
      'ورقة ' + sheetCode(lesson, type, seed) + ' · إصدار المحتوى ' + window.CONTENT.meta.contentVersion + '<br>' +
      'المصدر: ' + esc(window.CONTENT.meta.book) + ' — صفحة ' + lesson.bookPages.join('، ') +
      '</div></div>';
  }

  function renderWorksheet(lesson, opts, items, seed) {
    var out = '<article class="sheet" data-testid="sheet" data-type="ws">';
    out += head(lesson, 'ws', opts);
    out += '<ol class="sh-items">';
    items.forEach(function (item, i) {
      var it = item.ref;
      out += '<li class="sh-item" data-testid="item-' + (i + 1) + '">';
      out += '<div class="sh-stem">' + esc(it.stem) + '</div>';
      if (it.type === 'tf') {
        out += '<div class="sh-tf">' +
          '<span class="sh-box"></span> صح' +
          '<span class="sh-box"></span> خطأ' +
          '</div>';
      } else {
        out += '<div class="sh-opts">';
        item.options.forEach(function (o) {
          out += '<span class="sh-opt"><span class="sh-box"></span>' + esc(o) + '</span>';
        });
        out += '</div>';
      }
      out += '</li>';
    });
    out += '</ol>';
    out += foot(lesson, 'ws', opts, seed);
    out += '</article>';
    return out;
  }

  // A lesson number like ٣-٢ is two Arabic-Indic digits around a neutral hyphen; in RTL
  // text the bidi algorithm can flip them and print ٢-٣. bdi with dir=ltr pins the order.
  // A lesson number like ٣-٢ is two Arabic-Indic digits around a neutral hyphen, and in
  // right-to-left text the two can print in the opposite order from how they are stored.
  // So the sheet spells the relationship out in words: «الدرس الثالث من الفصل الثاني».
  var ORD = { '١':'الأول', '٢':'الثاني', '٣':'الثالث', '٤':'الرابع', '٥':'الخامس',
              '٦':'السادس', '٧':'السابع', '٨':'الثامن', '٩':'التاسع' };
  function numWords(n) {
    var m = String(n || '').split('-');
    if (m.length === 2 && ORD[m[0]] && ORD[m[1]]) {
      return 'الدرس ' + ORD[m[0]] + ' من الفصل ' + ORD[m[1]];
    }
    return String(n || '');
  }
  function numSpan(n) {
    return '<bdi dir="ltr">' + esc(n) + '</bdi>';
  }
  function renderKey(lesson, opts, items, seed) {
    var out = '<article class="sheet sheet-key" data-testid="key-sheet" data-type="key">';
    out += '<div class="sh-title"><span class="sh-type">مفتاح الإجابة</span><h1>' + esc(lesson.title) + '</h1>' +
      '<div class="sh-sub">' + esc(lesson.chapter) + ' · ' + numWords(lesson.num) + '</div></div>';
    out += '<table class="sh-keytable"><thead><tr><th>السؤال</th><th>الإجابة</th><th>ما ينبغي أن يعرفه التلميذ</th><th>صفحة الكتاب</th></tr></thead><tbody>';
    items.forEach(function (item, i) {
      var it = item.ref;
      var ans = it.type === 'tf' ? it.options[it.answer] : item.options[item.answer];
      // The question column prints the item's own stem, straight from the item, so the key
      // can never drift from what the pupil saw. A true/false stem that states the false
      // case is printed as it is, with the answer column carrying the verdict.
      out += '<tr><td>' + (i + 1) + '. ' + esc(it.stem) + '</td><td><b>' + esc(ans) + '</b></td><td>' + esc(it.knows) + '</td><td>' + it.page + '</td></tr>';
    });
    out += '</tbody></table>';
    out += foot(lesson, 'ws', opts, seed);
    out += '</article>';
    return out;
  }

  function renderFoldable(lesson, opts, items, seed) {
    var flaps = items.slice(0, 6);
    var out = '<article class="sheet sheet-fold" data-testid="sheet" data-type="fold">';
    out += head(lesson, 'fold', opts);
    out += '<div class="sh-flaps">';
    flaps.forEach(function (item, i) {
      var it = item.ref;
      var ans = it.type === 'tf' ? it.options[it.answer] : item.options[item.answer];
      out += '<div class="sh-flap" data-testid="flap-' + (i + 1) + '">' +
        '<div class="sh-flap-q"><b>' + (i + 1) + '.</b> ' + esc(it.stem) + '</div>' +
        (it.type === 'tf' ? '<div class="sh-flap-o">صح / خطأ</div>' :
          '<div class="sh-flap-o">' + item.options.map(function (o) { return '• ' + esc(o); }).join('<br>') + '</div>') +
        '<div class="sh-foldline">اطوِ هنا</div>' +
        '<div class="sh-flap-a">الإجابة: ' + esc(ans) + '</div>' +
        '</div>';
    });
    out += '</div>';
    out += foot(lesson, 'fold', opts, seed);
    out += '</article>';
    return out;
  }

  function renderPoster(lesson, opts, items, seed) {
    var facts = lesson.facts.slice(0, 4);
    var q = items.length ? items[0] : null;
    var out = '<article class="sheet sheet-poster" data-testid="sheet" data-type="poster">';
    out += '<div class="sh-poster-head"><span class="sh-type">بوستر الدرس</span>' +
      '<h1>' + esc(lesson.title) + '</h1>' +
      '<div class="sh-sub">' + esc(lesson.chapter) + ' · ' + numWords(lesson.num) + '</div></div>';
    out += '<ul class="sh-facts">';
    facts.forEach(function (f) { out += '<li>' + esc(f.t) + '</li>'; });
    out += '</ul>';
    if (q) {
      out += '<div class="sh-poster-q"><b>فكّر:</b> ' + esc(q.ref.stem) + '</div>';
    }
    out += foot(lesson, 'poster', opts, seed);
    out += '</article>';
    return out;
  }

  U.render = function (opts) {
    var lesson = U.lesson(opts.lesson);
    if (!lesson) return '<p class="warn">الدرس مش موجود.</p>';
    var items = U.pick(lesson, opts);
    var html = '';
    if (opts.type === 'fold') html = renderFoldable(lesson, opts, items, opts.seed);
    else if (opts.type === 'poster') html = renderPoster(lesson, opts, items, opts.seed);
    else html = renderWorksheet(lesson, opts, items, opts.seed);
    if (opts.key && opts.type !== 'poster') html += renderKey(lesson, opts, items, opts.seed);
    return html;
  };

  /* ---------------- URL state ---------------- */
  U.readState = function (defaults) {
    var s = Object.assign({}, defaults);
    var q = new URLSearchParams(location.search);
    ['t', 'n', 'lv', 's', 'h', 'k'].forEach(function (k) {
      if (q.has(k)) s[k === 'lv' ? 'level' : k === 's' ? 'seed' : k === 'h' ? 'header' : k === 'k' ? 'key' : k === 't' ? 'type' : k] =
        (k === 't') ? q.get(k) : (k === 'h' || k === 'k') ? q.get(k) === '1' : Number(q.get(k));
    });
    var h = (location.hash || '').replace(/^#/, '');
    h.split('&').forEach(function (pair) {
      if (!pair) return;
      var kv = pair.split('=');
      var k = kv[0], v = decodeURIComponent(kv[1] || '');
      if (k === 'n' || k === 'lv' || k === 's') s[k] = Number(v) || s[k];
      else if (k === 't' || k === 'l') s[k] = v;
      else if (k === 'h' || k === 'k') s[k] = v === '1';
    });
    return s;
  };
  U.writeState = function (state) {
    var h = 'l=' + state.lesson + '&t=' + state.type + '&n=' + state.n + '&lv=' + state.level +
      '&s=' + state.seed + '&h=' + (state.header ? 1 : 0) + '&k=' + (state.key ? 1 : 0);
    history.replaceState(null, '', '#' + h);
  };

  window.U = U;
})();
