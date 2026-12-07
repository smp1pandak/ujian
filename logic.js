/* PansaExam - fungsi murni (tanpa Firebase, tanpa DOM) dipakai ketiga laman.
   Dimuat sebagai skrip biasa: <script src="logic.js?v=1"></script> -> window.PL */
(function (root) {
  'use strict';

  var ALFABET_KODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  function esc(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function uid(prefix) {
    return prefix + '_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 7);
  }

  function safeUrl(u) {
    u = String(u || '').trim();
    var m = u.match(/^https?:\/\/drive\.google\.com\/file\/d\/([\w-]+)/i) || u.match(/^https?:\/\/drive\.google\.com\/(?:open|uc)\?(?:[^#]*&)?id=([\w-]+)/i);
    if (m) u = 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1200';
    return /^https?:\/\/\S+$/i.test(u) ? u : '';
  }

  // teks aman + rumus. Dikenali: \frac{a}{b}, \sqrt{x}, \times, \div, \cdot, x^{2}, x_{2}, atau $...$.
  // Kesalahan umum "frac{1}{2}" (tanpa \) diperbaiki otomatis saat ditampilkan.
  function fixBare(t) { return t.replace(/(^|[^\\A-Za-z])(frac|sqrt|dfrac)(?=\s*\{)/g, '$1\\$2'); }
  function readGroup(t, i) { // t[i] == '{' -> indeks setelah '}' penutup seimbang, atau -1
    var d = 0;
    for (var k = i; k < t.length; k++) {
      if (t[k] === '{') d++;
      else if (t[k] === '}') { d--; if (d === 0) return k + 1; }
    }
    return -1;
  }
  function mathAt(t, i) { // panjang satu satuan rumus yang mulai di i, atau 0
    var m, j;
    if (t[i] === '\\') {
      m = /^\\[a-zA-Z]+/.exec(t.slice(i)); if (!m) return 0;
      j = i + m[0].length;
      for (;;) {
        var p = j; while (t[p] === ' ') p++;
        if (t[p] === '{') { var e = readGroup(t, p); if (e < 0) break; j = e; }
        else if (t[p] === '[' && /^\\sqrt$/.test(m[0])) { var c = t.indexOf(']', p); if (c < 0) break; j = c + 1; }
        else break;
      }
      return j - i;
    }
    m = /^[A-Za-z0-9)]+(?=[\^_]\{)/.exec(t.slice(i));
    if (m) {
      j = i + m[0].length;
      while ((t[j] === '^' || t[j] === '_') && t[j + 1] === '{') { var e2 = readGroup(t, j + 1); if (e2 < 0) break; j = e2; }
      return j - i;
    }
    return 0;
  }
  function richParts(text) { // -> [{m:bool, s:string}]
    var t = fixBare(String(text === null || text === undefined ? '' : text));
    var parts = [], buf = '', i = 0;
    function flush() { if (buf) { parts.push({ m: false, s: buf }); buf = ''; } }
    while (i < t.length) {
      if (t[i] === '$') {
        var c = t.indexOf('$', i + 1);
        if (c > i + 1 && t.slice(i + 1, c).indexOf('\n') < 0) { flush(); parts.push({ m: true, s: t.slice(i + 1, c) }); i = c + 1; continue; }
      }
      var n = mathAt(t, i);
      if (n) {
        var end = i + n;
        for (;;) { // gabungkan rumus yang berdekatan: "\frac{1}{2} + \frac{1}{4}", "\sqrt{16} = 4"
          var mt = /^(\s*[=+\-*\/<>]\s*)/.exec(t.slice(end)), k = end;
          if (mt) k += mt[0].length; else { var sp = /^\s*/.exec(t.slice(end))[0].length; k += sp; }
          var n2 = mathAt(t, k);
          if (n2) { end = k + n2; continue; }
          if (mt) { var num = /^[0-9][0-9.,]*|^[A-Za-z]\b/.exec(t.slice(k)); if (num) { end = k + num[0].length; continue; } }
          break;
        }
        flush(); parts.push({ m: true, s: t.slice(i, end) }); i = end; continue;
      }
      buf += t[i]; i++;
    }
    flush();
    return parts;
  }
  function richCheck(text) { // -> {html, errors:[]}
    var K = (typeof window !== 'undefined') ? window.katex : (typeof katex !== 'undefined' ? katex : null);
    var out = '', errors = [];
    richParts(text).forEach(function (p) {
      if (!p.m) { out += esc(p.s); return; }
      if (!K) { out += esc(p.s); return; }
      try { out += K.renderToString(p.s.replace(/,(?=\d)/g, '{,}'), { throwOnError: true, output: 'html' }); }
      catch (e) { errors.push(p.s); out += '<span style="color:#b91c1c;background:#fee2e2;border-radius:3px;padding:0 3px;" title="Rumus salah">' + esc(p.s) + '</span>'; }
    });
    return { html: out, errors: errors };
  }
  function rich(text) { return richCheck(text).html; }

  // ---------- label & tampilan ----------
  function typeLabel(t) {
    if (t === 'pg') return 'Pilihan Ganda (ABCD)';
    if (t === 'pg_kompleks') return 'PG Kompleks (>1 Benar)';
    if (t === 'benar_salah') return 'Benar / Salah (3 Pernyataan)';
    return String(t);
  }

  function typeBadge(t) {
    if (t === 'pg') return '<span class="badge badge-blue">PG ABCD</span>';
    if (t === 'pg_kompleks') return '<span class="badge badge-purple">PG Kompleks</span>';
    if (t === 'benar_salah') return '<span class="badge badge-amber">Benar/Salah (3)</span>';
    return '<span class="badge">' + esc(t) + '</span>';
  }

  function formatKey(item, key) {
    if (item.type === 'pg') return key || '-';
    if (item.type === 'pg_kompleks') return Array.isArray(key) && key.length ? key.join(', ') : '-';
    if (item.type === 'benar_salah') {
      if (!Array.isArray(key)) return '-';
      return key.map(function (k, i) { return (i + 1) + ':' + (k === 'B' ? 'Benar' : 'Salah'); }).join(' | ');
    }
    return '-';
  }

  function formatAnswer(item, ans) {
    var kosong = '<span class="muted">(Kosong)</span>';
    if (ans === undefined || ans === null || ans === '') return kosong;
    if (item.type === 'pg') return esc(ans);
    if (item.type === 'pg_kompleks') {
      if (!Array.isArray(ans) || !ans.length) return kosong;
      return esc(ans.slice().sort().join(', '));
    }
    if (item.type === 'benar_salah') {
      if (!Array.isArray(ans)) return kosong;
      return ans.map(function (v, i) {
        return (i + 1) + ':' + (v === 'B' ? 'Benar' : (v === 'S' ? 'Salah' : '-'));
      }).join(' | ');
    }
    return esc(String(ans));
  }

  // ---------- pemisahan soal (dibaca siswa) dan kunci (rahasia) ----------
  // Bentuk "gabungan" dipakai editor guru/admin:
  //  pg:          {id,type,text,gambar?,options:{A..D},answer:'C'}
  //  pg_kompleks: {id,type,text,gambar?,options:{A..E},answers:['A','C']}
  //  benar_salah: {id,type,text,gambar?,statements:[{text,answer:'B'|'S'} x3]}
  function cleanOptImages(m) {
    var out = {}, any = false;
    ['A', 'B', 'C', 'D', 'E'].forEach(function (k) { var u = m && safeUrl(m[k]); if (u) { out[k] = u; any = true; } });
    return any ? out : null;
  }
  function splitQuestions(qs) {
    var items = [], kunci = {};
    (qs || []).forEach(function (q) {
      var it = { id: q.id, type: q.type, text: q.text || '' };
      var g = safeUrl(q.gambar);
      if (g) it.gambar = g;
      if (q.text2) it.text2 = q.text2;
      if (q.type === 'pg') {
        it.options = { A: q.options.A || '', B: q.options.B || '', C: q.options.C || '', D: q.options.D || '' };
        kunci[q.id] = q.answer || 'A';
        var oi = cleanOptImages(q.optionImages); if (oi) it.optionImages = oi;
      } else if (q.type === 'pg_kompleks') {
        it.options = {};
        ['A', 'B', 'C', 'D', 'E'].forEach(function (k) { if (q.options && (q.options[k] || (q.optionImages && q.optionImages[k]))) it.options[k] = q.options[k] || ''; });
        kunci[q.id] = (q.answers || []).slice().sort();
        var oi2 = cleanOptImages(q.optionImages); if (oi2) it.optionImages = oi2;
      } else if (q.type === 'benar_salah') {
        var st = q.statements || [];
        it.statements = [0, 1, 2].map(function (i) { var o = { text: (st[i] && st[i].text) || '' }; var gi = safeUrl(st[i] && st[i].gambar); if (gi) o.gambar = gi; return o; });
        kunci[q.id] = [0, 1, 2].map(function (i) { return (st[i] && st[i].answer) === 'S' ? 'S' : 'B'; });
      } else {
        return;
      }
      items.push(it);
    });
    return { items: items, kunci: kunci };
  }

  function joinQuestions(items, kunci) {
    kunci = kunci || {};
    return (items || []).map(function (it) {
      var q = { id: it.id, type: it.type, text: it.text || '' };
      if (it.gambar) q.gambar = it.gambar;
      if (it.text2) q.text2 = it.text2;
      var k = kunci[it.id];
      if (it.type === 'pg') {
        q.options = it.options || {};
        q.answer = typeof k === 'string' ? k : 'A';
        if (it.optionImages) q.optionImages = it.optionImages;
      } else if (it.type === 'pg_kompleks') {
        q.options = it.options || {};
        q.answers = Array.isArray(k) ? k.slice() : [];
        if (it.optionImages) q.optionImages = it.optionImages;
      } else if (it.type === 'benar_salah') {
        q.statements = (it.statements || []).map(function (s, i) {
          var o = { text: s.text || '', answer: Array.isArray(k) && k[i] === 'S' ? 'S' : 'B' }; if (s.gambar) o.gambar = s.gambar; return o;
        });
      }
      return q;
    });
  }

  // ---------- penilaian ----------
  function evaluate(item, ans, key) {
    if (!item) return false;
    if (item.type === 'pg') return typeof key === 'string' && ans === key;
    if (item.type === 'pg_kompleks') {
      if (!Array.isArray(ans) || !Array.isArray(key) || !ans.length) return false;
      return ans.slice().sort().join(',') === key.slice().sort().join(',');
    }
    if (item.type === 'benar_salah') {
      if (!Array.isArray(ans) || !Array.isArray(key) || key.length !== 3) return false;
      return key.every(function (k, i) { return ans[i] === k; });
    }
    return false;
  }

  function scoreAll(items, kunci, jawaban) {
    jawaban = jawaban || {};
    var benar = 0, total = (items || []).length;
    (items || []).forEach(function (it) {
      if (evaluate(it, jawaban[it.id], (kunci || {})[it.id])) benar++;
    });
    return { benar: benar, total: total, nilai: total ? Math.round((benar / total) * 10000) / 100 : 0 };
  }

  function isAnswered(item, ans) {
    if (item.type === 'pg') return !!ans;
    if (item.type === 'pg_kompleks') return Array.isArray(ans) && ans.length > 0;
    if (item.type === 'benar_salah') return Array.isArray(ans) && ans.length === 3 && ans.every(function (v) { return v === 'B' || v === 'S'; });
    return false;
  }

  function calcStats(scores) {
    if (!scores.length) return { n: 0, avg: 0, max: 0, min: 0 };
    var sum = scores.reduce(function (a, b) { return a + b; }, 0);
    return {
      n: scores.length,
      avg: Math.round(sum / scores.length * 10) / 10,
      max: Math.max.apply(null, scores),
      min: Math.min.apply(null, scores)
    };
  }

  // ---------- acak urutan soal (stabil per siswa+paket) ----------
  function hashSeed(str) {
    var h = 1779033703 ^ str.length;
    for (var i = 0; i < str.length; i++) {
      h = Math.imul(h ^ str.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    return function () {
      h = Math.imul(h ^ (h >>> 16), 2246822507);
      h = Math.imul(h ^ (h >>> 13), 3266489909);
      return (h ^= h >>> 16) >>> 0;
    };
  }
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seededShuffle(arr, seed) {
    var rnd = mulberry32(hashSeed(String(seed))());
    var a = arr.slice();
    for (var i = a.length - 1; i > 0; i--) {
      var j = Math.floor(rnd() * (i + 1));
      var t = a[i]; a[i] = a[j]; a[j] = t;
    }
    return a;
  }

  // ---------- kode acak, username, email ----------
  function randomCode(len, alphabet) {
    alphabet = alphabet || ALFABET_KODE;
    var out = '';
    var c = root.crypto || (typeof globalThis !== 'undefined' ? globalThis.crypto : null);
    var buf = (c && c.getRandomValues) ? c.getRandomValues(new Uint32Array(len)) : null;
    for (var i = 0; i < len; i++) {
      var r = buf ? buf[i] : Math.floor(Math.random() * 4294967296);
      out += alphabet[r % alphabet.length];
    }
    return out;
  }
  function genToken() { return randomCode(6); }
  function genPin() { return String(1000 + (parseInt(randomCode(6, '0123456789'), 10) % 9000)); }


  // ---------- target kelas ----------
  function normKelas(k) {
    var t = String(k || '').toUpperCase().replace(/KELAS/g, '').replace(/[\s.\-_\/]+/g, '');
    var m = /^(VIII|VII|IX)(.*)$/.exec(t);
    if (m) t = ({ VII: '7', VIII: '8', IX: '9' })[m[1]] + m[2];
    return t;
  }
  function tingkatOf(k) { var m = /^\d+/.exec(normKelas(k)); return m ? m[0] : ''; }
  // "semua" / kosong -> []; "7" = semua kelas 7; "7A" = kelas 7A; "8A, B, C" = 8A, 8B, 8C
  function parseKelasTarget(str) {
    var raw = String(str || '').trim();
    if (!raw || /^(semua|all|\*)/i.test(raw)) return [];
    var out = [], tingkat = '';
    raw.split(/[,;\n]+/).forEach(function (part) {
      var t = normKelas(part);
      if (!t) return;
      if (/^[A-Z]$/.test(t) && tingkat) t = tingkat + t;       // huruf saja ikut tingkat sebelumnya (8A, B, C)
      var m = /^\d+/.exec(t); if (m) tingkat = m[0];
      if (out.indexOf(t) < 0) out.push(t);
    });
    return out;
  }
  function kelasMatch(kelas, targets) {
    if (!targets || !targets.length) return true;
    var n = normKelas(kelas), t = tingkatOf(kelas);
    return targets.some(function (x) { return n === x || (/^\d+$/.test(x) && t === x); });
  }
  // ---------- agama ----------
  var AGAMA_LIST = ['Islam', 'Kristen', 'Katolik', 'Hindu', 'Buddha', 'Konghucu'];
  function normAgama(a) {
    var t = String(a || '').trim().toLowerCase().replace(/[^a-z]/g, '');
    if (!t) return '';
    if (/^(islam|muslim)/.test(t)) return 'Islam';
    if (/^(kristen|protestan)/.test(t)) return 'Kristen';
    if (/^(katolik|katholik|katulik|katholic|catholic)/.test(t)) return 'Katolik';
    if (/^hindu/.test(t)) return 'Hindu';
    if (/^(buddha|budha|buda)/.test(t)) return 'Buddha';
    if (/^(konghucu|khonghucu|konghuchu|kong)/.test(t)) return 'Konghucu';
    var o = String(a).trim(); return o.charAt(0).toUpperCase() + o.slice(1).toLowerCase();
  }
  // paket tanpa target agama -> semua siswa; paket khusus agama -> hanya siswa beragama itu
  function agamaMatch(agamaSiswa, target) {
    if (!target) return true;
    return normAgama(agamaSiswa) === normAgama(target);
  }
  // ---------- jadwal aktif paket ----------
  function tsMs(v) { return v && typeof v.toMillis === 'function' ? v.toMillis() : (typeof v === 'number' ? v : 0); }
  // aktif bila diaktifkan manual ATAU sedang berada di dalam jadwal mulai-selesai
  function inSchedule(p, now) { var a = tsMs(p.mulaiAt), b = tsMs(p.selesaiAt); return !!(a && b && a <= now && now <= b); }
  function pkgActiveNow(p, now) { return !!p.aktif || inSchedule(p, now == null ? Date.now() : now); }
  function pkgStatus(p, now) {
    now = now == null ? Date.now() : now;
    if (p.aktif) return 'manual';
    if (inSchedule(p, now)) return 'jadwal';
    var a = tsMs(p.mulaiAt), b = tsMs(p.selesaiAt);
    if (a && b) return now < a ? 'menunggu' : 'lewat';
    return 'nonaktif';
  }
  var ROMAN = { 7: 'VII (Tujuh)', 8: 'VIII (Delapan)', 9: 'IX (Sembilan)' };
  function kelasLabel(targets) {
    if (!targets || !targets.length) return 'Semua kelas';
    return targets.map(function (t) {
      var m = String(t).match(/^(\d+)\s*([A-Za-z]*)$/);
      if (!m) return String(t);
      if (!m[2]) return ROMAN[m[1]] || m[1];
      return ({ 7: 'VII', 8: 'VIII', 9: 'IX' }[m[1]] || m[1]) + ' ' + m[2].toUpperCase();
    }).join(', ');
  }
  function formatKelasTarget(targets) {
    if (!targets || !targets.length) return 'Semua kelas';
    return targets.map(function (x) { return /^\d+$/.test(x) ? 'Semua kelas ' + x : 'Kelas ' + x; }).join(', ');
  }

  function validUsername(u) { return /^[a-z0-9._-]{3,40}$/.test(String(u || '')); }
  function makeEmail(username, domain) {
    return String(username || '').trim().toLowerCase() + '@' + (domain || 'pansa.exam');
  }

  function usernameFromName(nama) {
    var s = String(nama || '').split(',')[0]
      .replace(/\b(drs|dra|dr|ir|hj|h|s\.?pd|m\.?pd|s\.?si|s\.?kom)\b\.?/gi, ' ')
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .toLowerCase().replace(/[^a-z\s]/g, ' ').trim();
    var w = s.split(/\s+/).filter(Boolean);
    if (!w.length) return '';
    if (w.length === 1) return w[0];
    return w[0] + '.' + w[w.length - 1].charAt(0);
  }

  // ---------- CSV ----------
  function detectDelimiter(text) {
    var first = String(text).split(/\r?\n/)[0] || '';
    var c = (first.match(/,/g) || []).length, s = (first.match(/;/g) || []).length, t = (first.match(/\t/g) || []).length;
    if (t > c && t > s) return '\t';
    return s > c ? ';' : ',';
  }

  function parseCSVText(text) {
    text = String(text || '').replace(/^﻿/, '');
    var delim = detectDelimiter(text);
    var rows = [], row = [], cur = '', inQ = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i], nx = text[i + 1];
      if (inQ) {
        if (ch === '"' && nx === '"') { cur += '"'; i++; }
        else if (ch === '"') inQ = false;
        else cur += ch;
      } else {
        if (ch === '"') inQ = true;
        else if (ch === delim) { row.push(cur); cur = ''; }
        else if (ch === '\r' && nx === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; i++; }
        else if (ch === '\n' || ch === '\r') { row.push(cur); rows.push(row); row = []; cur = ''; }
        else cur += ch;
      }
    }
    if (cur.length > 0 || row.length > 0) { row.push(cur); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
  }

  function csvCell(v) {
    v = (v === null || v === undefined) ? '' : String(v);
    return /[",\r\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCSV(rows) {
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n');
  }

  // ---------- impor soal ----------
  function normalizeType(raw) {
    var s = String(raw || '').trim().toUpperCase().replace(/[\s\-]+/g, '_');
    if (['PG', 'PILIHAN_GANDA', 'ABCD', 'SINGLE'].indexOf(s) >= 0) return 'pg';
    if (['PG_KOMPLEKS', 'PGK', 'MCMA', 'KOMPLEKS', 'PILIHAN_GANDA_KOMPLEKS', 'MULTIPLE'].indexOf(s) >= 0) return 'pg_kompleks';
    if (['BENAR_SALAH', 'BS', 'TF', 'TRUE_FALSE', 'PERNYATAAN'].indexOf(s) >= 0) return 'benar_salah';
    return null;
  }

  function bsKeys(raw) {
    return String(raw || '').toUpperCase().split(/[,;\s|]+/).filter(Boolean).map(function (x) {
      return (x.charAt(0) === 'B' || x === 'TRUE' || x === '1') ? 'B' : 'S';
    });
  }

  function rowsToQuestions(rows) {
    if (!rows || rows.length < 2) return [];
    var header = rows[0].map(function (h) { return String(h || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    function idx(names) {
      for (var n = 0; n < names.length; n++) { var i = header.indexOf(names[n].replace(/[^A-Z0-9]/g, '')); if (i !== -1) return i; }
      return -1;
    }
    var iTipe = idx(['TIPE', 'TYPE', 'JENIS', 'MODEL']);
    var iSoal = idx(['SOAL', 'PERTANYAAN', 'TEKS_SOAL', 'QUESTION']);
    var iT2 = idx(['SOAL2', 'SOAL_2', 'TEKS_SOAL2', 'LANJUTAN']);
    var iA = idx(['OPSI_A', 'OPSIAP1', 'A', 'PERNYATAAN_1']);
    var iB = idx(['OPSI_B', 'OPSIBP2', 'B', 'PERNYATAAN_2']);
    var iC = idx(['OPSI_C', 'OPSICP3', 'C', 'PERNYATAAN_3']);
    var iD = idx(['OPSI_D', 'D']);
    var iE = idx(['OPSI_E', 'E']);
    var iK = idx(['KUNCI', 'JAWABAN', 'ANSWER', 'KEY']);
    var iG = idx(['GAMBAR', 'URL_GAMBAR', 'IMAGE']);
    var iGO = ['A', 'B', 'C', 'D', 'E'].map(function (k, n) { return idx(['GAMBAR_' + k, 'GAMBAR_OPSI_' + k, 'GAMBAR' + k + 'P' + (n + 1), 'GAMBAR_' + k + '_P' + (n + 1)]); });
    function cell(cols, i, def) { return String((i >= 0 ? cols[i] : cols[def]) === undefined ? '' : (i >= 0 ? cols[i] : cols[def])).trim(); }

    var out = [];
    for (var r = 1; r < rows.length; r++) {
      var cols = rows[r];
      if (!cols || cols.every(function (c) { return !String(c || '').trim(); })) continue;
      var type = normalizeType(cell(cols, iTipe, 0));
      var text = cell(cols, iSoal, 1);
      if (!type || !text) continue;
      var vA = cell(cols, iA, 2), vB = cell(cols, iB, 3), vC = cell(cols, iC, 4),
          vD = cell(cols, iD, 5), vE = cell(cols, iE, 6), key = cell(cols, iK, 7).toUpperCase();
      var gambar = iG >= 0 ? safeUrl(cols[iG]) : '';
      var gOpt = iGO.map(function (i) { return i >= 0 ? safeUrl(cols[i]) : ''; });
      var q;
      if (type === 'pg') {
        q = { id: uid('q'), type: 'pg', text: text, options: { A: vA, B: vB, C: vC, D: vD },
              answer: key.replace(/[^A-D]/g, '').charAt(0) || 'A' };
        setOptImages(q, gOpt);
      } else if (type === 'pg_kompleks') {
        var opts = { A: vA, B: vB, C: vC, D: vD }; if (vE || gOpt[4]) opts.E = vE;
        var ks = key.split(/[,;|\s]+/).filter(function (x) { return opts[x]; });
        q = { id: uid('q'), type: 'pg_kompleks', text: text, options: opts,
              answers: Array.from(new Set(ks)).sort() };
        setOptImages(q, gOpt);
      } else {
        var p = bsKeys(key);
        q = { id: uid('q'), type: 'benar_salah', text: text, statements: [
          { text: vA, answer: p[0] || 'B' }, { text: vB, answer: p[1] || 'S' }, { text: vC, answer: p[2] || 'B' }] };
        [0, 1, 2].forEach(function (n) { if (gOpt[n]) q.statements[n].gambar = gOpt[n]; });
      }
      if (gambar) q.gambar = gambar;
      var t2 = iT2 >= 0 ? cell(cols, iT2, -1) : '';
      if (t2) q.text2 = t2;
      out.push(q);
    }
    return out;
  }

  function setOptImages(q, arr) {
    var m = {}, any = false;
    ['A', 'B', 'C', 'D', 'E'].forEach(function (k, n) { if (arr[n]) { m[k] = arr[n]; any = true; } });
    if (any) q.optionImages = m;
  }

  function parseWordPlainText(rawText) {
    var lines = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n')
      .split('\n').map(function (l) { return l.trim(); }).filter(Boolean);
    var out = [], cur = null;

    function flush() {
      if (!cur || !cur.text) { cur = null; return; }
      var q;
      if (cur.type === 'pg') {
        q = { id: uid('q'), type: 'pg', text: cur.text.trim(),
              options: { A: cur.options.A || '', B: cur.options.B || '', C: cur.options.C || '', D: cur.options.D || '' },
              answer: (cur.key || 'A').replace(/[^A-D]/g, '').charAt(0) || 'A' };
      } else if (cur.type === 'pg_kompleks') {
        var o = { A: cur.options.A || '', B: cur.options.B || '', C: cur.options.C || '', D: cur.options.D || '' };
        if (cur.options.E) o.E = cur.options.E;
        var ks = (cur.key || '').toUpperCase().split(/[,;\s]+/).filter(function (k) { return o[k]; });
        q = { id: uid('q'), type: 'pg_kompleks', text: cur.text.trim(), options: o,
              answers: Array.from(new Set(ks)).sort() };
      } else if (cur.type === 'benar_salah') {
        var k = bsKeys(cur.key);
        q = { id: uid('q'), type: 'benar_salah', text: cur.text.trim(), statements: [
          { text: cur.statements[0] || '', answer: k[0] || 'B' },
          { text: cur.statements[1] || '', answer: k[1] || 'S' },
          { text: cur.statements[2] || '', answer: k[2] || 'B' }] };
      }
      if (q) {
        if (cur.gambar) q.gambar = cur.gambar;
        if (cur.optImg && q.options) { var oi = cleanOptImages(cur.optImg); if (oi) q.optionImages = oi; }
        if (cur.stImg && q.statements) Object.keys(cur.stImg).forEach(function (n) { if (cur.stImg[n] && q.statements[n]) q.statements[n].gambar = cur.stImg[n]; });
        out.push(q);
      }
      cur = null;
    }

    lines.forEach(function (line) {
      var tag = line.match(/^\[(PG|PGK|PG_KOMPLEKS|BS|BENAR_SALAH)\]\s*(.*)$/i);
      if (tag) { flush(); cur = { type: normalizeType(tag[1]), text: tag[2] || '', options: {}, statements: [], key: '', gambar: '' }; return; }
      if (!cur) return;
      var km = line.match(/^KUNCI\s*[:=]\s*(.+)$/i);
      if (km) { cur.key = km[1].trim().toUpperCase(); return; }
      var gom = line.match(/^GAMBAR[\s_]*(?:OPSI[\s_]*)?(?:([A-E])|P?([1-3]))\s*[:=]\s*(\S+)$/i);
      if (gom) {
        var gu = safeUrl(gom[3]);
        if (gom[1]) { cur.optImg = cur.optImg || {}; cur.optImg[gom[1].toUpperCase()] = gu; }
        else { cur.stImg = cur.stImg || {}; cur.stImg[parseInt(gom[2], 10) - 1] = gu; }
        return;
      }
      var gm = line.match(/^GAMBAR\s*[:=]\s*(\S+)$/i);
      if (gm) { cur.gambar = safeUrl(gm[1]); return; }
      if (cur.type === 'pg' || cur.type === 'pg_kompleks') {
        var om = line.match(/^([A-E])[.):]\s*(.+)$/i);
        if (om) { cur.options[om[1].toUpperCase()] = om[2].trim(); return; }
      } else if (cur.type === 'benar_salah') {
        var sm = line.match(/^(?:P)?([1-3])[.):]\s*(.+)$/i);
        if (sm) { cur.statements[parseInt(sm[1], 10) - 1] = sm[2].trim(); return; }
      }
      if (!Object.keys(cur.options).length && !cur.statements.length) {
        cur.text = (cur.text ? cur.text + '\n' : '') + line.replace(/^SOAL\s*[:=]\s*/i, '');
      }
    });
    flush();
    return out;
  }

  // daftar peringatan untuk satu soal bentuk "gabungan" (kosong = layak)
  function hasOpt(q, k) { return !!((q.options && String(q.options[k] || '').trim()) || (q.optionImages && q.optionImages[k])); }
  function validateQuestion(q) {
    var w = [];
    if (!q.text || !String(q.text).trim()) w.push('teks soal kosong');
    if (q.type === 'pg') {
      ['A', 'B', 'C', 'D'].forEach(function (k) { if (!hasOpt(q, k)) w.push('opsi ' + k + ' kosong'); });
      if (!q.answer || !hasOpt(q, q.answer)) w.push('kunci tidak cocok dengan opsi');
    } else if (q.type === 'pg_kompleks') {
      if (!q.answers || q.answers.length < 2) w.push('PG kompleks perlu minimal 2 kunci');
      ['A', 'B', 'C', 'D'].forEach(function (k) { if (!hasOpt(q, k)) w.push('opsi ' + k + ' kosong'); });
    } else if (q.type === 'benar_salah') {
      if (!q.statements || q.statements.length !== 3 || q.statements.some(function (s) { return !s.text && !s.gambar; })) w.push('3 pernyataan harus terisi');
    }
    return w;
  }

  // ---------- impor akun (siswa / guru) ----------
  function parseUserRows(rows, role, takenUsernames) {
    var taken = new Set(Array.from(takenUsernames || []).map(function (u) { return String(u).toLowerCase(); }));
    var list = [], errors = [];
    if (!rows || rows.length < 2) return { list: list, errors: ['File kosong atau tidak ada baris data.'] };
    var header = rows[0].map(function (h) { return String(h || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); });
    function idx(names) { for (var n = 0; n < names.length; n++) { var i = header.indexOf(names[n].replace(/[^A-Z0-9]/g, '')); if (i !== -1) return i; } return -1; }
    var iNama = idx(['NAMA', 'NAMA_LENGKAP', 'NAMA_SISWA', 'NAMA_GURU']);
    var iNisn = idx(['NISN', 'NIS', 'NOMOR_PESERTA', 'ID']);
    var iKelas = idx(['KELAS', 'ROMBEL']);
    var iMapel = idx(['MAPEL', 'MATA_PELAJARAN']);
    var iAgama = idx(['AGAMA']);
    var iUser = idx(['USERNAME', 'USER']);
    var iPass = idx(['PASSWORD', 'KATA_SANDI', 'SANDI']);
    if (iNama < 0) return { list: list, errors: ['Kolom NAMA tidak ditemukan pada baris judul.'] };
    function get(cols, i) { return i >= 0 && cols[i] !== undefined ? String(cols[i]).trim() : ''; }

    for (var r = 1; r < rows.length; r++) {
      var cols = rows[r];
      if (!cols || cols.every(function (c) { return !String(c || '').trim(); })) continue;
      var nama = get(cols, iNama);
      var baris = r + 1;
      if (!nama) { errors.push('Baris ' + baris + ': nama kosong.'); continue; }
      var nisn = get(cols, iNisn), kelas = get(cols, iKelas), mapel = get(cols, iMapel), agama = normAgama(get(cols, iAgama));
      var user = get(cols, iUser).toLowerCase();
      if (!user) user = role === 'siswa' ? String(nisn).toLowerCase() : usernameFromName(nama);
      user = user.replace(/\s+/g, '');
      if (!validUsername(user)) { errors.push('Baris ' + baris + ' (' + nama + '): username "' + user + '" tidak valid (3-40 karakter: huruf kecil, angka, titik, garis bawah, tanda hubung).'); continue; }
      if (role === 'guru' && taken.has(user) && !get(cols, iUser)) {
        var n = 2; while (taken.has(user + n)) n++; user = user + n;
      }
      if (taken.has(user)) { errors.push('Baris ' + baris + ' (' + nama + '): username "' + user + '" kembar.'); continue; }
      var pass = get(cols, iPass);
      if (!pass) pass = randomCode(role === 'siswa' ? 6 : 8);
      if (pass.length < 6) { errors.push('Baris ' + baris + ' (' + nama + '): password minimal 6 karakter.'); continue; }
      taken.add(user);
      var u = { role: role, nama: nama, username: user, password: pass };
      if (role === 'siswa') { u.nisn = nisn; u.kelas = kelas; u.agama = agama; } else { u.mapel = mapel; }
      list.push(u);
    }
    return { list: list, errors: errors };
  }

  // ---------- templat ----------
  function templateSoalRows() {
    return [
      ['Tipe', 'Soal', 'Gambar', 'Soal2', 'OpsiA_P1', 'OpsiB_P2', 'OpsiC_P3', 'OpsiD', 'OpsiE', 'Kunci', 'GambarA_P1', 'GambarB_P2', 'GambarC_P3', 'GambarD', 'GambarE'],
      ['PG', 'Organ pernapasan tempat pertukaran oksigen dan karbon dioksida adalah ...', '', '', 'Alveolus', 'Trakea', 'Bronkus', 'Laring', '', 'A', '', '', '', '', ''],
      ['PG', 'Perhatikan gambar berikut!', 'https://drive.google.com/file/d/ID_FILE/view', 'Luas persegi tersebut adalah ...', '16 cm^{2}', '8 cm^{2}', '4 cm^{2}', '12 cm^{2}', '', 'A', '', '', '', '', ''],
      ['PG', 'Hasil dari \\frac{1}{2} + \\frac{1}{4} adalah ...', '', '', '\\frac{3}{4}', '\\frac{2}{6}', '\\frac{1}{8}', '\\frac{2}{4}', '', 'A', '', '', '', '', ''],
      ['MCMA', 'Pilihlah bilangan prima berikut! (jawaban lebih dari satu)', '', '', '2', '9', '11', '15', '', 'A|C', '', '', '', '', ''],
      ['PERNYATAAN', 'Tentukan kebenaran pernyataan berikut:', '', '', '\\sqrt{16} = 4', '2^{3} = 6', '\\frac{1}{2} = 0,5', '', '', 'Benar|Salah|Benar', '', '', '', '', ''],
      ['PG', 'Manakah bangun datar berikut yang memiliki 4 sisi sama panjang?', '', '', '', '', '', '', '', 'B', 'https://alamat-gambar-opsi-A', 'https://alamat-gambar-opsi-B', 'https://alamat-gambar-opsi-C', 'https://alamat-gambar-opsi-D', '']
    ];
  }
  function templateWordHTML() {
    return '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Template Soal</title></head><body>' +
      '<p>[PG]</p><p>Hasil dari 12 x 8 - 16 adalah ...</p><p>A. 70</p><p>B. 80</p><p>C. 90</p><p>D. 100</p><p>KUNCI: B</p><p><br></p>' +
      '<p>[PG_KOMPLEKS]</p><p>Manakah hewan berikut yang termasuk mamalia? (Pilih lebih dari satu jawaban benar)</p>' +
      '<p>A. Paus</p><p>B. Hiu</p><p>C. Kelelawar</p><p>D. Buaya</p><p>E. Lumba-lumba</p><p>KUNCI: A,C,E</p><p><br></p>' +
      '<p>[BENAR_SALAH]</p><p>Perhatikan 3 pernyataan tentang tata surya berikut. Tentukan Benar (B) atau Salah (S)!</p>' +
      '<p>1. Merkurius adalah planet terdekat dengan Matahari.</p><p>2. Bulan memancarkan cahaya sendiri seperti bintang.</p>' +
      '<p>3. Bumi berevolusi mengelilingi Matahari dalam waktu sekitar 365 hari.</p><p>KUNCI: B,S,B</p>' +
      '<p><br></p><p>Catatan: untuk menambahkan gambar, tulis satu baris "GAMBAR: https://alamat-gambar" setelah teks soal. Gambar pada pilihan: "GAMBAR_A: https://..." (A-E), pada pernyataan: "GAMBAR_P1: https://..." (P1-P3).</p>' +
      '</body></html>';
  }
  function templateSiswaRows() {
    return [['NAMA', 'NISN', 'KELAS', 'AGAMA', 'USERNAME', 'PASSWORD'],
      ['Contoh Siswa Satu', '0051234001', 'VII A', 'Islam', '', ''],
      ['Contoh Siswa Dua', '0051234002', 'VII A', 'Kristen', '', '']];
  }
  function templateGuruRows() {
    return [['NAMA', 'MAPEL', 'USERNAME', 'PASSWORD'],
      ['Budi Santoso, S.Pd', 'Matematika', '', ''],
      ['Siti Aminah, M.Pd', 'IPA', '', '']];
  }

  root_export({
    esc: esc, uid: uid, safeUrl: safeUrl,
    typeLabel: typeLabel, typeBadge: typeBadge, rich: rich, normKelas: normKelas, tingkatOf: tingkatOf, parseKelasTarget: parseKelasTarget, kelasMatch: kelasMatch, tsMs: tsMs, inSchedule: inSchedule, pkgActiveNow: pkgActiveNow, pkgStatus: pkgStatus, kelasLabel: kelasLabel, normAgama: normAgama, agamaMatch: agamaMatch, AGAMA_LIST: AGAMA_LIST, formatKelasTarget: formatKelasTarget, richCheck: richCheck, formatKey: formatKey, formatAnswer: formatAnswer,
    splitQuestions: splitQuestions, joinQuestions: joinQuestions,
    evaluate: evaluate, scoreAll: scoreAll, isAnswered: isAnswered, calcStats: calcStats,
    seededShuffle: seededShuffle, randomCode: randomCode, genToken: genToken, genPin: genPin,
    validUsername: validUsername, makeEmail: makeEmail, usernameFromName: usernameFromName,
    parseCSVText: parseCSVText, toCSV: toCSV,
    normalizeType: normalizeType, rowsToQuestions: rowsToQuestions, parseWordPlainText: parseWordPlainText,
    validateQuestion: validateQuestion, parseUserRows: parseUserRows,
    templateSoalRows: templateSoalRows, templateWordHTML: templateWordHTML,
    templateSiswaRows: templateSiswaRows, templateGuruRows: templateGuruRows
  });

  function root_export(obj) {
    if (typeof module !== 'undefined' && module.exports) module.exports = obj;
    else root.PL = obj;
  }
})(typeof window !== 'undefined' ? window : globalThis);
