/* PansaExam - modul bersama laman Guru & Admin:
   paket soal, editor soal, import Word/Excel/CSV, preview, hasil, analisis, rilis nilai. */
import {
  db, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc, query, where,
  writeBatch, serverTimestamp, getCountFromServer, friendlyError, NAMA_SEKOLAH, Timestamp
} from './fb.js?v=20261207a';

const PL = window.PL;
const esc = PL.esc;
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- util umum
export function showToast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}
export function closeModal(id) { $(id).classList.add('hidden'); }
export function openModal(id) { $(id).classList.remove('hidden'); }
export function ts(v) {
  if (!v) return '-';
  const d = v.toDate ? v.toDate() : new Date(v);
  return isNaN(d) ? '-' : d.toLocaleString('id-ID');
}
export function triggerDownload(content, filename, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click();
  setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 300);
}
export function toLocalInput(ms) {
  if (!ms) return '';
  const d = new Date(ms), z = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + 'T' + z(d.getHours()) + ':' + z(d.getMinutes());
}
export function downloadCSV(rows, filename) {
  triggerDownload('﻿' + PL.toCSV(rows), filename, 'text/csv;charset=utf-8;');
}
export function safeName(s) { return String(s || 'ujian').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'ujian'; }
function loading(msg) { return '<div class="loading-row"><span class="spinner"></span> ' + esc(msg || 'Memuat...') + '</div>'; }
function errBox(e) { return '<div class="err-msg">' + esc(friendlyError(e)) + '</div>'; }

async function deleteInChunks(refs) {
  for (let i = 0; i < refs.length; i += 400) {
    const b = writeBatch(db);
    refs.slice(i, i + 400).forEach((r) => b.delete(r));
    await b.commit();
  }
}

// ---------------------------------------------------------------- berkas: baca tabel & unduh templat
export async function readTableFile(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.csv') || name.endsWith('.txt')) return PL.parseCSVText(await file.text());
  if (name.endsWith('.xlsx') || name.endsWith('.xls')) {
    if (typeof XLSX === 'undefined') throw new Error('Pustaka Excel belum termuat (butuh internet). Gunakan berkas .csv.');
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' })
      .map((r) => r.map((c) => (c === null || c === undefined ? '' : String(c))));
  }
  throw new Error('Format tidak didukung. Gunakan .xlsx, .xls, atau .csv');
}

export async function importQuestionsFromFile(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.docx')) {
    if (typeof mammoth === 'undefined') throw new Error('Pustaka Word (.docx) belum termuat (butuh internet). Gunakan templat .doc/.txt atau Excel/CSV.');
    const res = await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() });
    return PL.parseWordPlainText(res.value || '');
  }
  if (name.endsWith('.doc')) {
    const text = await file.text();
    const plain = /<html|<p/i.test(text)
      ? text.replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n').replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ')
      : text;
    return PL.parseWordPlainText(plain);
  }
  if (name.endsWith('.txt')) {
    const text = await file.text();
    return /^\s*\[(PG|PGK|PG_KOMPLEKS|BS|BENAR_SALAH)\]/im.test(text) ? PL.parseWordPlainText(text) : PL.rowsToQuestions(PL.parseCSVText(text));
  }
  return PL.rowsToQuestions(await readTableFile(file));
}

export function downloadTemplate(kind, format) {
  const rows = kind === 'soal' ? PL.templateSoalRows() : (kind === 'siswa' ? PL.templateSiswaRows() : PL.templateGuruRows());
  const base = 'template_' + kind;
  if (format === 'xlsx' && typeof XLSX !== 'undefined') {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template_' + kind);
    XLSX.writeFile(wb, base + '.xlsx');
  } else {
    downloadCSV(rows, base + '.csv');
  }
}
export function downloadTemplateWord() {
  triggerDownload(PL.templateWordHTML(), 'template_soal.doc', 'application/msword;charset=utf-8;');
}

// ---------------------------------------------------------------- panel
export function createPanel(ctx) {
  const role = ctx.role;                     // 'guru' | 'admin'
  const uidMe = ctx.uid;
  const namaMe = ctx.nama || (role === 'admin' ? 'Admin' : 'Guru');

  let pkgs = [];
  let tokenMap = {};
  let selectedPkgId = null;
  let qs = [];            // soal bentuk gabungan (editor)
  let qsPkg = null;
  let rc = null;          // cache hasil: {pid, items, kunci, rows, sesiCount}
  let resultBusy = false;

  const getPkg = (id) => pkgs.find((p) => p.id === id);

  // ------------------------------------------------------------ paket
  async function loadPackages() {
    const col = collection(db, 'paket');
    const snap = await getDocs(role === 'admin' ? col : query(col, where('createdBy', '==', uidMe)));
    pkgs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    pkgs.sort((a, b) => (b.dibuat && b.dibuat.toMillis ? b.dibuat.toMillis() : 0) - (a.dibuat && a.dibuat.toMillis ? a.dibuat.toMillis() : 0));
    tokenMap = {};
    if (role === 'admin') {
      await Promise.all(pkgs.map(async (p) => {
        const t = await getDoc(doc(db, 'token', p.id));
        tokenMap[p.id] = t.exists() ? t.data().token : '';
      }));
    }
    return pkgs;
  }

  function fmtJadwal(p) {
    const a = PL.tsMs(p.mulaiAt), b = PL.tsMs(p.selesaiAt);
    if (!(a && b)) return '';
    const f = (ms) => new Date(ms).toLocaleString('id-ID', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    return '<small class="muted" style="display:block;margin-top:4px;line-height:1.35;">📅 ' + esc(f(a)) + '<br>s.d. ' + esc(f(b)) + '</small>';
  }
  function statusBtn(p) {
    const st = PL.pkgStatus(p);
    const m = { manual: ['btn-success', 'Aktif'], jadwal: ['btn-success', 'Aktif (jadwal)'], menunggu: ['btn-warning', 'Terjadwal'], lewat: ['btn-secondary', 'Jadwal selesai'], nonaktif: ['btn-secondary', 'Nonaktif'] }[st];
    return '<button class="btn btn-sm ' + m[0] + '" onclick="togglePkgActive(\'' + p.id + '\')">' + m[1] + '</button>' + fmtJadwal(p);
  }
  function renderPackages() {
    const tbody = $('pkgTableBody');
    if (!tbody) return;
    const cols = role === 'admin' ? 7 : 6;
    if (!pkgs.length) {
      tbody.innerHTML = '<tr><td colspan="' + cols + '" class="muted" style="text-align:center;padding:24px;">Belum ada paket soal. Klik tombol tambah paket untuk memulai.</td></tr>';
      return;
    }
    if (role === 'admin') {
      tbody.innerHTML = pkgs.map((p) => '<tr>' +
        '<td><strong>' + esc(p.judul) + '</strong><br><small class="muted">' + esc(p.mapel) + '</small><br><small class="badge badge-blue">' + esc(PL.formatKelasTarget(p.kelasTarget)) + '</small>' + (p.agamaTarget ? ' <small class="badge badge-amber">Agama ' + esc(p.agamaTarget) + '</small>' : '') + '</td>' +
        '<td>' + esc(p.createdByName || 'Admin') + '</td>' +
        '<td>' + p.durasi + ' mnt &bull; <strong>' + (p.jumlahSoal || 0) + '</strong> soal</td>' +
        '<td>' + (tokenMap[p.id] ? '<span class="code-pill">' + esc(tokenMap[p.id]) + '</span>' : '<span class="badge badge-red">belum ada</span>') +
        ' <button class="btn btn-outline btn-sm" title="Rilis Token Baru" onclick="releaseNewToken(\'' + p.id + '\')">🔄 Rilis</button></td>' +
        '<td><span class="code-pill" style="background:#fef3c7;border-color:#fcd34d;">' + esc(p.exitPin) + '</span> ' +
        '<button class="btn btn-outline btn-sm" title="Ubah PIN Keluar" onclick="quickEditPin(\'' + p.id + '\')">🔑</button></td>' +
        '<td>' + statusBtn(p) + '</td>' +
        '<td><div class="btn-group">' +
        '<button class="btn btn-primary btn-sm" onclick="openQuestionManager(\'' + p.id + '\')">📝 Kelola Soal</button>' +
        '<button class="btn btn-secondary btn-sm" onclick="openPackageModal(\'' + p.id + '\')">Edit</button>' +
        '<button class="btn btn-danger btn-sm" onclick="deletePackage(\'' + p.id + '\')">Hapus</button></div></td></tr>').join('');
    } else {
      tbody.innerHTML = pkgs.map((p) => '<tr>' +
        '<td><strong>' + esc(p.judul) + '</strong><br><small class="badge badge-blue">' + esc(PL.formatKelasTarget(p.kelasTarget)) + '</small>' + (p.agamaTarget ? ' <small class="badge badge-amber">Agama ' + esc(p.agamaTarget) + '</small>' : '') + '</td><td>' + esc(p.mapel) + '</td><td>' + p.durasi + ' menit</td>' +
        '<td><strong>' + (p.jumlahSoal || 0) + '</strong> soal</td>' +
        '<td>' + (PL.pkgActiveNow(p) ? '<span class="badge badge-green">Aktif</span>' : (PL.pkgStatus(p) === 'menunggu' ? '<span class="badge badge-blue">Terjadwal</span>' : '<span class="badge badge-amber">Menunggu Aktivasi Admin</span>')) + fmtJadwal(p) + '</td>' +
        '<td><div class="btn-group">' +
        '<button class="btn btn-primary btn-sm" onclick="openQuestionManager(\'' + p.id + '\')">📝 Kelola Soal</button>' +
        '<button class="btn btn-warning btn-sm" onclick="previewPkg(\'' + p.id + '\')">👁️ Preview</button>' +
        '<button class="btn btn-secondary btn-sm" onclick="openPackageModal(\'' + p.id + '\')">Edit</button></div></td></tr>').join('');
    }
  }

  async function refreshPackages() {
    const tbody = $('pkgTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="7">' + loading('Memuat paket soal...') + '</td></tr>';
    try { await loadPackages(); } catch (e) { if (tbody) tbody.innerHTML = '<tr><td colspan="7">' + errBox(e) + '</td></tr>'; return; }
    renderPackages();
  }

  function openPackageModal(id) {
    if (id) {
      const p = getPkg(id);
      if (!p) return;
      $('pkgModalTitle').textContent = 'Edit Paket Soal';
      $('pkgId').value = p.id;
      $('pkgTitle').value = p.judul;
      $('pkgMapel').value = p.mapel;
      $('pkgDuration').value = p.durasi;
      $('pkgAcak').checked = p.acak !== false;
      $('pkgAcakOpsi').checked = !!p.acakPilihan;
      $('pkgAcakPern').checked = !!p.acakPernyataan;
      $('pkgKelas').value = (p.kelasTarget || []).join(', ');
      $('pkgAgama').value = p.agamaTarget || '';
      $('pkgKumpul').value = p.kumpulSisa || 0;
      $('pkgMaxPel').value = p.maxPelanggaran == null ? 3 : p.maxPelanggaran;
      $('pkgWajibApp').checked = !!p.wajibApp;
      if (role === 'admin') {
        $('pkgToken').value = tokenMap[p.id] || PL.genToken();
        $('pkgExitPin').value = p.exitPin;
        $('pkgActive').checked = !!p.aktif;
        if ($('pkgMulai')) { $('pkgMulai').value = toLocalInput(PL.tsMs(p.mulaiAt)); $('pkgSelesai').value = toLocalInput(PL.tsMs(p.selesaiAt)); }
      }
    } else {
      $('pkgModalTitle').textContent = role === 'admin' ? 'Buat Paket Soal Baru' : 'Input Paket Soal Baru';
      $('pkgId').value = '';
      $('pkgTitle').value = '';
      $('pkgMapel').value = role === 'guru' ? (ctx.mapel || '') : '';
      $('pkgDuration').value = 60;
      $('pkgAcak').checked = true;
      $('pkgAcakOpsi').checked = true;
      $('pkgAcakPern').checked = true;
      $('pkgKelas').value = '';
      $('pkgAgama').value = '';
      $('pkgKumpul').value = 0;
      $('pkgMaxPel').value = 3;
      $('pkgWajibApp').checked = false;
      if (role === 'admin') {
        $('pkgToken').value = PL.genToken();
        $('pkgExitPin').value = PL.genPin();
        $('pkgActive').checked = false;
        if ($('pkgMulai')) { $('pkgMulai').value = ''; $('pkgSelesai').value = ''; }
      }
    }
    openModal('packageModal');
  }

  async function savePackage(e) {
    e.preventDefault();
    const id = $('pkgId').value;
    const base = {
      judul: $('pkgTitle').value.trim(),
      mapel: $('pkgMapel').value.trim(),
      durasi: parseInt($('pkgDuration').value, 10) || 60,
      acak: $('pkgAcak').checked,
      acakPilihan: $('pkgAcakOpsi').checked,
      acakPernyataan: $('pkgAcakPern').checked,
      kelasTarget: PL.parseKelasTarget($('pkgKelas').value),
      agamaTarget: PL.normAgama($('pkgAgama').value),
      maxPelanggaran: Math.max(0, parseInt($('pkgMaxPel').value, 10) || 0),
      wajibApp: $('pkgWajibApp').checked,
      kumpulSisa: Math.max(0, Math.min(parseInt($('pkgDuration').value, 10) || 60, parseInt($('pkgKumpul').value, 10) || 0))
    };
    if (role === 'admin' && $('pkgMulai')) {
      const a = $('pkgMulai').value, b = $('pkgSelesai').value;
      if ((a && !b) || (!a && b)) { alert('Isi tanggal & jam MULAI dan SELESAI aktif sekaligus, atau kosongkan keduanya.'); return; }
      if (a && b) {
        const ma = new Date(a).getTime(), mb = new Date(b).getTime();
        if (!(mb > ma)) { alert('Waktu selesai aktif harus setelah waktu mulai.'); return; }
        base.mulaiAt = Timestamp.fromMillis(ma); base.selesaiAt = Timestamp.fromMillis(mb); base.terjadwal = true;
      } else { base.mulaiAt = null; base.selesaiAt = null; base.terjadwal = false; }
    }
    const btn = e.submitter || $('packageForm').querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    try {
      if (id) {
        const upd = Object.assign({}, base);
        const b = writeBatch(db);
        if (role === 'admin') {
          upd.exitPin = $('pkgExitPin').value.trim();
          upd.aktif = $('pkgActive').checked;
          const tok = $('pkgToken').value.trim().toUpperCase();
          b.set(doc(db, 'token', id), { token: tok });
          tokenMap[id] = tok;
        }
        b.update(doc(db, 'paket', id), upd);
        await b.commit();
        Object.assign(getPkg(id), upd);
        showToast('Paket soal diperbarui.');
      } else {
        const nid = PL.uid('pkg');
        const data = Object.assign({}, base, {
          createdBy: uidMe, createdByName: namaMe, jumlahSoal: 0, dibuat: serverTimestamp(),
          exitPin: role === 'admin' ? $('pkgExitPin').value.trim() : PL.genPin(),
          aktif: role === 'admin' ? $('pkgActive').checked : false
        });
        const b = writeBatch(db);
        b.set(doc(db, 'paket', nid), data);
        if (role === 'admin') b.set(doc(db, 'token', nid), { token: $('pkgToken').value.trim().toUpperCase() });
        await b.commit();
        selectedPkgId = nid;
        await loadPackages();
        showToast('Paket soal dibuat. Silakan input atau import soal.');
        closeModal('packageModal');
        renderPackages();
        await openQuestionManager(nid);
        return;
      }
      closeModal('packageModal');
      renderPackages();
      if (selectedPkgId) renderQuestionManager();
    } catch (err) {
      alert('Gagal menyimpan paket: ' + friendlyError(err));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function releaseNewToken(id) {
    const t = PL.genToken();
    try {
      await setDoc(doc(db, 'token', id), { token: t });
      tokenMap[id] = t;
      renderPackages();
      showToast('Token baru dirilis: ' + t);
    } catch (e) { alert(friendlyError(e)); }
  }

  async function quickEditPin(id) {
    const p = getPkg(id);
    if (!p) return;
    const pin = prompt('PIN Keluar baru untuk paket "' + p.judul + '":', p.exitPin);
    if (pin === null || !pin.trim()) return;
    try {
      await updateDoc(doc(db, 'paket', id), { exitPin: pin.trim() });
      p.exitPin = pin.trim();
      renderPackages();
      showToast('PIN Keluar diperbarui: ' + p.exitPin);
    } catch (e) { alert(friendlyError(e)); }
  }

  async function togglePkgActive(id) {
    const p = getPkg(id);
    if (!p) return;
    const now = Date.now();
    const activeNow = PL.pkgActiveNow(p, now);
    const next = !activeNow;
    const upd = { aktif: next };
    if (!next && PL.inSchedule(p, now)) {
      if (!confirm('Paket sedang aktif karena jadwal. Nonaktifkan sekarang dan hapus jadwalnya?')) return;
      upd.mulaiAt = null; upd.selesaiAt = null; upd.terjadwal = false;
    }
    if (next && !(p.jumlahSoal > 0) && !confirm('Paket ini belum punya soal. Tetap diaktifkan?')) return;
    try {
      const b = writeBatch(db);
      if (next && !tokenMap[id]) {
        tokenMap[id] = PL.genToken();
        b.set(doc(db, 'token', id), { token: tokenMap[id] });
      }
      b.update(doc(db, 'paket', id), upd);
      await b.commit();
      Object.assign(p, upd);
      renderPackages();
      showToast('Status paket: ' + (next ? 'AKTIF (siswa bisa melihat dan memasukkan token)' : 'Nonaktif'));
    } catch (e) { alert(friendlyError(e)); }
  }

  async function deletePackage(id) {
    if (!confirm('Hapus paket ini beserta seluruh soal, kunci, dan hasil ujiannya? Tindakan ini tidak bisa dibatalkan.')) return;
    try {
      const refs = [doc(db, 'paket', id), doc(db, 'soal', id), doc(db, 'kunci', id), doc(db, 'token', id)];
      const h = await getDocs(query(collection(db, 'hasil'), where('paketId', '==', id)));
      const s = await getDocs(query(collection(db, 'sesi'), where('paketId', '==', id)));
      h.docs.forEach((d) => refs.push(d.ref));
      s.docs.forEach((d) => refs.push(d.ref));
      await deleteInChunks(refs);
      pkgs = pkgs.filter((p) => p.id !== id);
      if (selectedPkgId === id) closeQuestionManager();
      if (rc && rc.pid === id) rc = null;
      renderPackages();
      showToast('Paket soal dihapus.');
    } catch (e) { alert('Gagal menghapus: ' + friendlyError(e)); }
  }

  // ------------------------------------------------------------ editor soal
  async function loadQuestions(pid) {
    const [s, k] = await Promise.all([getDoc(doc(db, 'soal', pid)), getDoc(doc(db, 'kunci', pid))]);
    const items = s.exists() ? (s.data().items || []) : [];
    const kunci = k.exists() ? (k.data().kunci || {}) : {};
    qs = PL.joinQuestions(items, kunci);
    qsPkg = pid;
  }

  async function persistQuestions() {
    const pid = qsPkg;
    const sp = PL.splitQuestions(qs);
    const b = writeBatch(db);
    b.set(doc(db, 'soal', pid), { items: sp.items, jumlah: sp.items.length, diperbarui: serverTimestamp() });
    b.set(doc(db, 'kunci', pid), { kunci: sp.kunci });
    b.update(doc(db, 'paket', pid), { jumlahSoal: sp.items.length });
    await b.commit();
    const p = getPkg(pid);
    if (p) p.jumlahSoal = sp.items.length;
  }

  async function openQuestionManager(pid) {
    selectedPkgId = pid;
    $('questionManagerCard').classList.remove('hidden');
    $('qmTitle').textContent = 'Kelola Soal: ' + ((getPkg(pid) || {}).judul || '');
    $('questionListContainer').innerHTML = loading('Memuat soal...');
    try { await loadQuestions(pid); } catch (e) { $('questionListContainer').innerHTML = errBox(e); return; }
    renderQuestionManager();
    $('questionManagerCard').scrollIntoView({ behavior: 'smooth' });
  }

  function closeQuestionManager() {
    selectedPkgId = null; qs = []; qsPkg = null;
    $('questionManagerCard').classList.add('hidden');
  }

  function ensureText2() {
    if ($('qText2')) return;
    const g = $('qGambar').closest('.form-group');
    const d = document.createElement('div');
    d.className = 'form-group';
    d.innerHTML = '<label>Teks Lanjutan setelah Gambar (opsional)</label><textarea id="qText2" class="form-control" placeholder="Contoh: Luas persegi tersebut adalah ..."></textarea>';
    g.parentNode.insertBefore(d, g.nextSibling);
    setupMath(d);
  }

  const MATH_BTNS = [
    ['a/b', '\\frac{}{}', 'Pecahan'], ['x²', '^{}', 'Pangkat'], ['x₂', '_{}', 'Indeks bawah'], ['√', '\\sqrt{}', 'Akar'],
    ['×', ' \\times ', 'Kali'], ['÷', ' \\div ', 'Bagi'], ['·', ' \\cdot ', 'Titik kali'], ['±', ' \\pm ', 'Plus minus'],
    ['≤', ' \\leq ', 'Kurang dari sama dengan'], ['≥', ' \\geq ', 'Lebih dari sama dengan'], ['≠', ' \\neq ', 'Tidak sama dengan'],
    ['π', '\\pi ', 'Pi'], ['°', '^{\\circ}', 'Derajat']
  ];
  let lastField = null;
  function setupMath(afterGroup) {
    const modal = $('questionModal');
    if (!modal || $('mathBar')) return;
    const bar = document.createElement('div');
    bar.id = 'mathBar';
    bar.innerHTML = '<div class="math-help"><strong>Menulis rumus matematika</strong> (klik tombol di bawah untuk menyisipkan, atau ketik sendiri):' +
      '<details style="margin-top:6px;"><summary style="cursor:pointer;color:#1d4ed8;">Lihat contoh penulisan</summary><div style="line-height:1.9;margin-top:6px;">' +
      'Pecahan: <code>\\frac{1}{2}</code> &nbsp; Pangkat: <code>2^{3}</code> &nbsp; Akar: <code>\\sqrt{16}</code><br>' +
      'Kali: <code>\\times</code> &nbsp; Bagi: <code>\\div</code> &nbsp; Titik kali: <code>\\cdot</code><br>' +
      'Contoh lengkap: <code>\\frac{8^{3} \\times 4^{4}}{16^{3}}</code><br>' +
      'Pecahan campuran: <code>2\\frac{1}{3}</code> &nbsp; Desimal: <code>0,5</code> &nbsp; Persen: <code>25\\%</code><br>' +
      'Tanda <code>\\</code> (garis miring terbalik) wajib ada di depan frac, sqrt, times, div. Bagian yang merah di Pratinjau berarti rumus salah.' +
      '</div></details></div><div class="math-bar"></div>';
    const barBtns = bar.querySelector('.math-bar');
    MATH_BTNS.forEach((b) => {
      const btn = document.createElement('button');
      btn.type = 'button'; btn.textContent = b[0]; btn.title = b[2];
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        const el = lastField && modal.contains(lastField) ? lastField : $('qText');
        const v = el.value, s = el.selectionStart == null ? v.length : el.selectionStart, e2 = el.selectionEnd == null ? s : el.selectionEnd;
        const ins = b[1], caret = ins.indexOf('{}');
        el.value = v.slice(0, s) + ins + v.slice(e2);
        const pos = s + (caret >= 0 ? caret + 1 : ins.length);
        el.focus(); el.setSelectionRange(pos, pos);
        updateMathPreview();
      });
      barBtns.appendChild(btn);
    });
    const prev = document.createElement('div');
    prev.id = 'mathPrevWrap';
    prev.innerHTML = '<div class="math-prev"><small>Pratinjau: begini tampilan soal di layar siswa</small><div id="mathPrev"></div><div id="mathErr" class="math-err"></div></div>';
    const tg = $('qText').closest('.form-group');
    tg.parentNode.insertBefore(bar, tg.nextSibling);
    const body = $('qDynamicFields');
    body.parentNode.insertBefore(prev, body.nextSibling);
    modal.addEventListener('focusin', (e) => { if (/^(TEXTAREA|INPUT)$/.test(e.target.tagName) && e.target.type !== 'radio' && e.target.type !== 'checkbox' && e.target.type !== 'hidden') lastField = e.target; });
    modal.addEventListener('input', updateMathPreview);
    modal.addEventListener('change', updateMathPreview);
  }
  function collectDraft() {
    const type = $('qType').value, val = (id) => ($(id) ? $(id).value.trim() : '');
    const q = { type, text: val('qText'), text2: val('qText2'), gambar: PL.safeUrl(val('qGambar')) };
    if (type === 'pg' || type === 'pg_kompleks') {
      q.options = { A: val('opt_A'), B: val('opt_B'), C: val('opt_C'), D: val('opt_D') };
      if (type === 'pg_kompleks' && val('opt_E')) q.options.E = val('opt_E');
    } else {
      q.statements = [0, 1, 2].map((i) => ({ text: val('st_text_' + i) }));
    }
    return q;
  }
  function updateMathPreview() {
    const box = $('mathPrev'); if (!box) return;
    const q = collectDraft();
    let errs = [];
    const R = (t) => { const r = PL.richCheck(t); errs = errs.concat(r.errors); return r.html; };
    let html = '<div class="eq-stem" style="white-space:pre-wrap;">' + (q.text ? R(q.text) : '<span class="muted">(teks soal belum diisi)</span>') + '</div>';
    if (q.gambar) html += '<img class="q-img" src="' + esc(q.gambar) + '" alt="Gambar soal" referrerpolicy="no-referrer" />';
    if (q.text2) html += '<div class="eq-stem" style="white-space:pre-wrap;">' + R(q.text2) + '</div>';
    if (q.type === 'pg' || q.type === 'pg_kompleks') {
      html += '<div>' + Object.keys(q.options).filter((k) => q.options[k]).map((k) =>
        '<div class="cbt-option"><div class="cbt-key-circle' + (q.type === 'pg_kompleks' ? ' cbt-key-square' : '') + '">' + k + '</div><div>' + R(q.options[k]) + '</div></div>').join('') + '</div>';
    } else {
      html += '<table><thead><tr><th style="width:40px;">No</th><th>Pernyataan</th><th style="width:70px;text-align:center;">Benar</th><th style="width:70px;text-align:center;">Salah</th></tr></thead><tbody>' +
        q.statements.map((s, i) => '<tr><td>' + (i + 1) + '</td><td>' + (s.text ? R(s.text) : '<span class="muted">-</span>') + '</td><td style="text-align:center;"><input type="radio" disabled /></td><td style="text-align:center;"><input type="radio" disabled /></td></tr>').join('') + '</tbody></table>';
    }
    box.innerHTML = html;
    $('mathErr').textContent = errs.length ? 'Rumus perlu diperbaiki: ' + errs.join('  |  ') : '';
  }

  function optImg(u) { return u ? '<img class="opt-img" src="' + esc(u) + '" alt="Gambar pilihan" loading="lazy" referrerpolicy="no-referrer" />' : ''; }
  function bodyHTML(q, showKey) {
    const OI = q.optionImages || {};
    const img = (q.gambar ? '<img class="q-img" src="' + esc(q.gambar) + '" alt="Gambar soal" loading="lazy" referrerpolicy="no-referrer" />' : '') +
      (q.text2 ? '<div style="white-space:pre-wrap;margin:6px 0;">' + PL.rich(q.text2) + '</div>' : '');
    if (q.type === 'pg') {
      return img + '<ul class="q-opt-list">' + ['A', 'B', 'C', 'D'].map((k) =>
        '<li class="q-opt ' + (showKey && q.answer === k ? 'correct' : '') + '"><strong>' + k + '.</strong> <span>' + PL.rich((q.options || {})[k] || '') + optImg(OI[k]) + '</span>' +
        (showKey && q.answer === k ? '<span class="badge badge-green" style="margin-left:auto">Kunci</span>' : '') + '</li>').join('') + '</ul>';
    }
    if (q.type === 'pg_kompleks') {
      return img + '<ul class="q-opt-list">' + Object.keys(q.options || {}).filter((k) => q.options[k] || OI[k]).map((k) => {
        const isKey = (q.answers || []).includes(k);
        return '<li class="q-opt ' + (showKey && isKey ? 'correct' : '') + '"><span>' + (showKey && isKey ? '☑️' : '⬜') + '</span> <strong>' + k + '.</strong> <span>' + PL.rich(q.options[k] || '') + optImg(OI[k]) + '</span>' +
          (showKey && isKey ? '<span class="badge badge-green" style="margin-left:auto">Benar</span>' : '') + '</li>';
      }).join('') + '</ul>';
    }
    if (q.type === 'benar_salah') {
      return img + '<table style="margin-top:8px;"><thead><tr><th style="width:45px;">No</th><th>Pernyataan</th>' +
        (showKey ? '<th style="width:120px;">Kunci</th>' : '<th style="width:80px;text-align:center;">Benar</th><th style="width:80px;text-align:center;">Salah</th>') +
        '</tr></thead><tbody>' + (q.statements || []).map((st, i) => '<tr><td>' + (i + 1) + '</td><td>' + PL.rich(st.text || '') + optImg(st.gambar) + '</td>' +
          (showKey ? '<td><span class="badge ' + (st.answer === 'B' ? 'badge-green' : 'badge-red') + '">' + (st.answer === 'B' ? 'Benar' : 'Salah') + '</span></td>'
                   : '<td style="text-align:center;"><input type="radio" disabled /></td><td style="text-align:center;"><input type="radio" disabled /></td>') +
          '</tr>').join('') + '</tbody></table>';
    }
    return '';
  }

  function renderQuestionManager() {
    const pkg = getPkg(selectedPkgId);
    if (!pkg) { closeQuestionManager(); return; }
    $('questionManagerCard').classList.remove('hidden');
    $('qmTitle').textContent = 'Kelola Soal: ' + pkg.judul;
    $('qmSub').textContent = 'Mapel: ' + pkg.mapel + ' | Jumlah: ' + qs.length + ' soal | Durasi: ' + pkg.durasi + ' menit' +
      (role === 'admin' ? ' | Token: ' + (tokenMap[pkg.id] || '-') + ' | PIN Keluar: ' + pkg.exitPin : '');
    const c = $('questionListContainer');
    if (!qs.length) {
      c.innerHTML = '<div class="alert alert-warn">Paket ini belum memiliki soal. Tambahkan soal manual atau import dari Word/Excel/CSV.</div>';
      return;
    }
    const bad = qs.filter((q) => PL.validateQuestion(q).length).length;
    c.innerHTML = (bad ? '<div class="alert alert-warn"><strong>' + bad + ' soal</strong> perlu diperiksa (tanda ⚠️ di bawah): ada bagian kosong atau kunci belum sesuai.</div>' : '') +
      qs.map((q, i) => {
        const w = PL.validateQuestion(q);
        return '<div class="q-item"><div class="q-head"><div><strong>Soal #' + (i + 1) + '</strong> &nbsp; ' + PL.typeBadge(q.type) +
          (w.length ? ' <span class="badge badge-red" title="' + esc(w.join('; ')) + '">⚠️ ' + esc(w[0]) + '</span>' : '') + '</div>' +
          '<div class="btn-group"><button class="btn btn-secondary btn-sm" onclick="openQuestionModal(\'' + q.id + '\')">✏️ Edit</button>' +
          '<button class="btn btn-danger btn-sm" onclick="deleteQuestion(\'' + q.id + '\')">Hapus</button></div></div>' +
          '<div style="white-space:pre-wrap;margin-bottom:8px;">' + PL.rich(q.text) + '</div>' + bodyHTML(q, true) + '</div>';
      }).join('');
  }

  function openQuestionModal(qId) {
    if (!getPkg(selectedPkgId)) return;
    if (qId) {
      const q = qs.find((x) => x.id === qId);
      if (!q) return;
      $('qModalTitle').textContent = 'Edit Soal Model TKA';
      $('qId').value = q.id; $('qType').value = q.type; $('qText').value = q.text; $('qGambar').value = q.gambar || ''; ensureText2(); $('qText2').value = q.text2 || '';
      renderQuestionTypeFields(q); updateMathPreview();
    } else {
      $('qModalTitle').textContent = 'Tambah Soal Model TKA';
      $('qId').value = ''; $('qType').value = 'pg'; $('qText').value = ''; $('qGambar').value = ''; ensureText2(); $('qText2').value = '';
      renderQuestionTypeFields(null); updateMathPreview();
    }
    openModal('questionModal');
  }

  function renderQuestionTypeFields(existing) {
    const type = $('qType').value;
    const wrap = $('qDynamicFields');
    if (type === 'pg') {
      const opts = (existing && existing.options) || {};
      const ans = (existing && existing.answer) || 'A';
      const oi = (existing && existing.optionImages) || {};
      wrap.innerHTML = '<div class="alert alert-info" style="margin-bottom:12px;">Pilihan Ganda ABCD: pilih 1 kunci jawaban benar. Setiap opsi boleh berisi teks, gambar, atau keduanya.</div>' +
        ['A', 'B', 'C', 'D'].map((k) => '<div class="form-group" style="margin-bottom:12px;"><div style="display:flex;gap:10px;align-items:center;">' +
          '<label style="margin:0;width:85px;display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="radio" name="pgKey" value="' + k + '" ' + (ans === k ? 'checked' : '') + ' /> Opsi ' + k + '</label>' +
          '<input type="text" id="opt_' + k + '" class="form-control" value="' + esc(opts[k] || '') + '" placeholder="Isi jawaban opsi ' + k + '" /></div>' +
          '<input type="text" id="optimg_' + k + '" class="form-control" style="margin:6px 0 0 95px;width:calc(100% - 95px);font-size:12.5px;" value="' + esc(oi[k] || '') + '" placeholder="URL gambar opsi ' + k + ' (opsional, https://...)" /></div>').join('');
    } else if (type === 'pg_kompleks') {
      const opts = (existing && existing.options) || {};
      const ans = (existing && existing.answers) || ['A', 'B'];
      const oi = (existing && existing.optionImages) || {};
      wrap.innerHTML = '<div class="alert alert-info" style="margin-bottom:12px;">Pilihan Ganda Kompleks: centang lebih dari 1 opsi yang benar (Opsi E opsional). Setiap opsi boleh berisi teks, gambar, atau keduanya.</div>' +
        ['A', 'B', 'C', 'D', 'E'].map((k) => '<div class="form-group" style="margin-bottom:12px;"><div style="display:flex;gap:10px;align-items:center;">' +
          '<label style="margin:0;width:90px;display:flex;align-items:center;gap:6px;cursor:pointer;"><input type="checkbox" name="pgkKey" value="' + k + '" ' + (ans.includes(k) ? 'checked' : '') + ' /> Opsi ' + k + '</label>' +
          '<input type="text" id="opt_' + k + '" class="form-control" value="' + esc(opts[k] || '') + '" placeholder="Isi pilihan ' + k + (k === 'E' ? ' (opsional)' : '') + '" /></div>' +
          '<input type="text" id="optimg_' + k + '" class="form-control" style="margin:6px 0 0 100px;width:calc(100% - 100px);font-size:12.5px;" value="' + esc(oi[k] || '') + '" placeholder="URL gambar opsi ' + k + ' (opsional, https://...)" /></div>').join('');
    } else {
      const st = (existing && existing.statements) || [{ text: '', answer: 'B' }, { text: '', answer: 'S' }, { text: '', answer: 'B' }];
      wrap.innerHTML = '<div class="alert alert-info" style="margin-bottom:12px;">Benar / Salah: masukkan 3 pernyataan dan kunci jawabannya.</div>' +
        [0, 1, 2].map((i) => '<div class="card" style="padding:12px;margin-bottom:10px;background:#f8fafc;"><div class="form-group" style="margin-bottom:8px;"><label>Pernyataan ' + (i + 1) + '</label>' +
          '<input type="text" id="st_text_' + i + '" class="form-control" value="' + esc((st[i] && st[i].text) || '') + '" placeholder="Teks pernyataan (boleh kosong bila memakai gambar)" />' +
          '<input type="text" id="st_img_' + i + '" class="form-control" style="margin-top:6px;font-size:12.5px;" value="' + esc((st[i] && st[i].gambar) || '') + '" placeholder="URL gambar pernyataan ' + (i + 1) + ' (opsional, https://...)" /></div>' +
          '<div style="display:flex;gap:18px;font-size:13.5px;">' +
          '<label style="cursor:pointer;"><input type="radio" name="st_ans_' + i + '" value="B" ' + ((st[i] ? st[i].answer : 'B') === 'B' ? 'checked' : '') + ' /> Benar</label>' +
          '<label style="cursor:pointer;"><input type="radio" name="st_ans_' + i + '" value="S" ' + ((st[i] && st[i].answer === 'S') ? 'checked' : '') + ' /> Salah</label></div></div>').join('');
    }
  }

  // membaca isian URL gambar opsi; false = ada URL tidak valid (sudah diberi peringatan)
  function readOptImages(keys) {
    const m = {};
    for (const k of keys) {
      const el = $('optimg_' + k); const v = el ? el.value.trim() : '';
      if (!v) continue;
      const u = PL.safeUrl(v);
      if (!u) { alert('URL gambar opsi ' + k + ' harus diawali http:// atau https://'); return false; }
      m[k] = u;
    }
    return Object.keys(m).length ? m : null;
  }

  async function saveQuestion(e) {
    e.preventDefault();
    const qId = $('qId').value;
    const type = $('qType').value;
    const nq = { id: qId || PL.uid('q'), type: type, text: $('qText').value.trim() };
    const g = $('qGambar').value.trim();
    if (g) {
      if (!PL.safeUrl(g)) { alert('URL gambar harus diawali http:// atau https://'); return; }
      nq.gambar = g;
    }
    const t2 = ($('qText2') ? $('qText2').value.trim() : '');
    if (t2) nq.text2 = t2;
    if (type === 'pg') {
      const k = document.querySelector('input[name="pgKey"]:checked');
      nq.options = { A: $('opt_A').value.trim(), B: $('opt_B').value.trim(), C: $('opt_C').value.trim(), D: $('opt_D').value.trim() };
      nq.answer = k ? k.value : 'A';
      const oi = readOptImages(['A', 'B', 'C', 'D']); if (oi === false) return;
      if (oi) nq.optionImages = oi;
      const miss = ['A', 'B', 'C', 'D'].filter((x) => !nq.options[x] && !(oi && oi[x]));
      if (miss.length) { alert('Opsi ' + miss.join(', ') + ' belum diisi (isi teks atau URL gambar).'); return; }
    } else if (type === 'pg_kompleks') {
      const o = { A: $('opt_A').value.trim(), B: $('opt_B').value.trim(), C: $('opt_C').value.trim(), D: $('opt_D').value.trim() };
      const oe = $('opt_E').value.trim();
      if (oe) o.E = oe;
      else if ($('optimg_E').value.trim()) o.E = '';
      const oi = readOptImages(['A', 'B', 'C', 'D', 'E']); if (oi === false) return;
      if (oi) nq.optionImages = oi;
      const missK = ['A', 'B', 'C', 'D'].filter((x) => !o[x] && !(oi && oi[x]));
      if (missK.length) { alert('Opsi ' + missK.join(', ') + ' belum diisi (isi teks atau URL gambar).'); return; }
      const chk = Array.from(document.querySelectorAll('input[name="pgkKey"]:checked')).map((c) => c.value).filter((k) => o[k] || (oi && oi[k]));
      if (chk.length < 2) { alert('Pilihan Ganda Kompleks wajib memiliki minimal 2 jawaban benar!'); return; }
      nq.options = o; nq.answers = chk.sort();
    } else {
      nq.statements = [];
      for (let i = 0; i < 3; i++) {
        const gi = $('st_img_' + i).value.trim();
        if (gi && !PL.safeUrl(gi)) { alert('URL gambar pernyataan ' + (i + 1) + ' harus diawali http:// atau https://'); return; }
        const tx = $('st_text_' + i).value.trim();
        if (!tx && !gi) { alert('Pernyataan ' + (i + 1) + ' belum diisi (isi teks atau URL gambar).'); return; }
        const st = { text: tx, answer: (document.querySelector('input[name="st_ans_' + i + '"]:checked') || { value: 'B' }).value };
        if (gi) st.gambar = PL.safeUrl(gi);
        nq.statements.push(st);
      }
    }
    const before = qs.slice();
    if (qId) { const i = qs.findIndex((x) => x.id === qId); if (i !== -1) qs[i] = nq; } else qs.push(nq);
    try {
      await persistQuestions();
      closeModal('questionModal'); renderPackages(); renderQuestionManager();
      showToast(qId ? 'Soal diperbarui.' : 'Soal ditambahkan.');
    } catch (err) {
      qs = before;
      alert('Gagal menyimpan soal: ' + friendlyError(err));
    }
  }

  async function deleteQuestion(qId) {
    if (!confirm('Hapus soal ini?')) return;
    const before = qs.slice();
    qs = qs.filter((x) => x.id !== qId);
    try { await persistQuestions(); renderPackages(); renderQuestionManager(); showToast('Soal dihapus.'); }
    catch (err) { qs = before; alert('Gagal menghapus: ' + friendlyError(err)); }
  }

  // ------------------------------------------------------------ import soal
  function openImportModal() { $('importFileInput').value = ''; $('importResult').innerHTML = ''; openModal('importModal'); }

  async function processImportFile() {
    const f = $('importFileInput').files && $('importFileInput').files[0];
    if (!f) { alert('Pilih file Word/Excel/CSV terlebih dahulu.'); return; }
    const btn = $('btnDoImport');
    btn.disabled = true;
    try {
      const imported = await importQuestionsFromFile(f);
      if (!imported.length) { alert('Tidak ada soal valid yang terbaca. Pastikan format sesuai template.'); return; }
      const before = qs.slice();
      qs = qs.concat(imported);
      try { await persistQuestions(); }
      catch (err) { qs = before; throw err; }
      const bad = imported.filter((q) => PL.validateQuestion(q).length).length;
      closeModal('importModal'); renderPackages(); renderQuestionManager();
      showToast('Berhasil mengimpor ' + imported.length + ' soal' + (bad ? ' (' + bad + ' perlu diperiksa)' : '') + '.');
    } catch (err) {
      alert('Gagal import: ' + (err && err.code ? friendlyError(err) : err.message));
    } finally { btn.disabled = false; }
  }

  // ------------------------------------------------------------ preview
  async function previewPkg(pid) {
    selectedPkgId = pid;
    $('previewModalTitle').textContent = 'Preview: ' + ((getPkg(pid) || {}).judul || '');
    $('previewModalBody').innerHTML = loading('Memuat soal...');
    openModal('previewModal');
    try { if (qsPkg !== pid) await loadQuestions(pid); } catch (e) { $('previewModalBody').innerHTML = errBox(e); return; }
    renderPreviewBody();
  }
  function openPreviewModal() { if (selectedPkgId) previewPkg(selectedPkgId); }
  function renderPreviewBody() {
    const show = $('previewShowKey').checked;
    if (!qs.length) { $('previewModalBody').innerHTML = '<p class="muted">Belum ada soal dalam paket ini.</p>'; return; }
    $('previewModalBody').innerHTML = qs.map((q, i) => '<div class="q-item"><div class="q-head"><div><strong>Nomor ' + (i + 1) + '</strong> &nbsp; ' + PL.typeBadge(q.type) + '</div>' +
      '<button class="btn btn-secondary btn-sm" onclick="closeModal(\'previewModal\'); openQuestionManager(\'' + selectedPkgId + '\').then(function(){openQuestionModal(\'' + q.id + '\')})">✏️ Edit</button></div>' +
      '<div style="font-size:15px;white-space:pre-wrap;margin-bottom:10px;">' + PL.rich(q.text) + '</div>' + bodyHTML(q, show) + '</div>').join('');
  }

  // ------------------------------------------------------------ hasil & analisis
  function populateResultPkgSelect() {
    const sel = $('resultPkgSelect');
    const prev = sel.value;
    if (!pkgs.length) { sel.innerHTML = '<option value="">(Belum ada paket soal)</option>'; rc = null; renderResultsView(); return; }
    sel.innerHTML = pkgs.map((p) => '<option value="' + p.id + '">' + esc(p.judul) + ' (' + esc(p.mapel) + ')</option>').join('');
    if (prev && pkgs.some((p) => p.id === prev)) sel.value = prev;
    if (!rc || rc.pid !== sel.value) { rc = null; renderResultsView(); }
  }

  async function loadResults(force) {
    const pid = $('resultPkgSelect').value;
    if (!pid) return;
    if (resultBusy) return;
    if (!force && rc && rc.pid === pid) { renderResultsView(); return; }
    resultBusy = true;
    $('resultLoadInfo').innerHTML = loading('Memuat hasil siswa (1 bacaan per siswa)...');
    try {
      const hq = role === 'admin'
        ? query(collection(db, 'hasil'), where('paketId', '==', pid))
        : query(collection(db, 'hasil'), where('paketId', '==', pid), where('guruId', '==', uidMe));
      const [hs, s, k] = await Promise.all([getDocs(hq), getDoc(doc(db, 'soal', pid)), getDoc(doc(db, 'kunci', pid))]);
      let sesiCount = null;
      if (role === 'admin') {
        try { sesiCount = (await getCountFromServer(query(collection(db, 'sesi'), where('paketId', '==', pid)))).data().count; } catch (e) { sesiCount = null; }
      }
      const items = s.exists() ? (s.data().items || []) : [];
      const kunci = k.exists() ? (k.data().kunci || {}) : {};
      const rows = hs.docs.map((d) => {
        const data = d.data();
        const sc = PL.scoreAll(items, kunci, data.jawaban);
        return { id: d.id, data: data, benar: sc.benar, total: sc.total, nilai: sc.nilai };
      });
      rows.sort((a, b) => String(a.data.kelas || '').localeCompare(String(b.data.kelas || ''), 'id', { numeric: true }) || String(a.data.nama || '').localeCompare(String(b.data.nama || ''), 'id'));
      rc = { pid: pid, items: items, kunci: kunci, rows: rows, sesiCount: sesiCount, loadedAt: new Date() };
      $('resultLoadInfo').innerHTML = '';
    } catch (e) {
      $('resultLoadInfo').innerHTML = errBox(e);
    } finally { resultBusy = false; }
    renderResultsView();
  }

  function switchResultSubTab(tab) {
    $('resTabScore').classList.toggle('active', tab === 'scores');
    $('resTabAnalysis').classList.toggle('active', tab === 'analysis');
    $('resSubScores').classList.toggle('hidden', tab !== 'scores');
    $('resSubAnalysis').classList.toggle('hidden', tab !== 'analysis');
  }

  function renderResultsView() {
    const scoreBody = $('resultScoreBody');
    const anaBody = $('resultAnalysisBody');
    if (!rc) {
      $('resultStats').innerHTML = '';
      scoreBody.innerHTML = '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px;">Pilih paket lalu klik <strong>Tampilkan / Muat Hasil</strong>. Data baru dibaca dari server saat tombol diklik (hemat kuota).</td></tr>';
      anaBody.innerHTML = '<tr><td colspan="9" class="muted" style="text-align:center;">-</td></tr>';
      return;
    }
    const done = rc.rows.filter((r) => r.data.selesai);
    const sc = PL.calcStats(done.map((r) => r.nilai));
    const running = rc.rows.length - done.length;
    $('resultStats').innerHTML =
      '<div class="stat-card"><div class="label">Selesai</div><div class="value">' + done.length + '</div></div>' +
      '<div class="stat-card"><div class="label">Sedang Mengerjakan</div><div class="value">' + running + '</div></div>' +
      (role === 'admin' && rc.sesiCount !== null ? '<div class="stat-card"><div class="label">Sudah Memulai (sesi)</div><div class="value">' + rc.sesiCount + '</div></div>' : '') +
      '<div class="stat-card"><div class="label">Rata-Rata</div><div class="value">' + sc.avg.toFixed(1) + '</div></div>' +
      '<div class="stat-card"><div class="label">Tertinggi</div><div class="value">' + sc.max.toFixed(1) + '</div></div>' +
      '<div class="stat-card"><div class="label">Terendah</div><div class="value">' + sc.min.toFixed(1) + '</div></div>';
    $('resultLoadInfo').innerHTML = '<small class="muted">Dimuat ' + rc.loadedAt.toLocaleTimeString('id-ID') + '. Nilai dihitung di perangkat ini dari jawaban siswa dan kunci. Siswa yang belum memberi data selama 5 menit pertama belum muncul.</small>';

    if (!rc.rows.length) {
      scoreBody.innerHTML = '<tr><td colspan="9" class="muted" style="text-align:center;padding:24px;">Belum ada data pengerjaan untuk paket ini.</td></tr>';
    } else {
      scoreBody.innerHTML = rc.rows.map((r, i) => {
        const d = r.data;
        const badge = d.selesai ? '<span class="badge badge-green">Selesai</span>' : '<span class="badge badge-amber">Mengerjakan</span>';
        const cls = r.nilai >= 75 ? 'badge-green' : (r.nilai >= 50 ? 'badge-amber' : 'badge-red');
        return '<tr><td>' + (i + 1) + '</td><td><strong>' + esc(d.nama) + '</strong></td><td>' + esc(d.kelas || '-') + '</td>' +
          '<td><code>' + esc(d.username || '') + '</code></td><td>' + badge + (d.pelanggaran ? ' <span class="badge badge-red" title="Jumlah pelanggaran dari aplikasi">⚠ ' + d.pelanggaran + '</span>' : '') + (d.dirilis ? ' <span class="badge badge-blue" title="Nilai sudah dirilis ke siswa">dirilis</span>' : '') + '</td>' +
          '<td>' + (d.selesai ? esc(ts(d.selesaiPada)) : esc(ts(d.diperbarui))) + '</td>' +
          '<td><strong>' + r.benar + '</strong> / ' + r.total + '</td>' +
          '<td><span class="badge ' + cls + '">' + r.nilai.toFixed(1) + '</span>' + (d.selesai ? '' : ' <small class="muted">sementara</small>') + '</td>' +
          '<td><div class="btn-group"><button class="btn btn-secondary btn-sm" onclick="openStudentDetail(\'' + r.id + '\')">🔍 Detail</button>' +
          (role === 'admin' ? '<button class="btn btn-warning btn-sm" onclick="resetSingleResult(\'' + r.id + '\')">🔄 Reset</button>' : '') + '</div></td></tr>';
      }).join('');
    }

    if (!rc.items.length) {
      anaBody.innerHTML = '<tr><td colspan="9" class="muted" style="text-align:center;">Tidak ada soal pada paket ini.</td></tr>';
      return;
    }
    anaBody.innerHTML = rc.items.map((q, idx) => {
      let ok = 0; const dist = {};
      done.forEach((r) => {
        const ans = r.data.jawaban ? r.data.jawaban[q.id] : undefined;
        if (PL.evaluate(q, ans, rc.kunci[q.id])) ok++;
        let k = 'Kosong';
        if (q.type === 'pg' && ans) k = ans;
        else if (q.type === 'pg_kompleks' && Array.isArray(ans) && ans.length) k = ans.slice().sort().join('+');
        else if (q.type === 'benar_salah' && Array.isArray(ans)) k = ans.map((x) => x || '-').join('');
        dist[k] = (dist[k] || 0) + 1;
      });
      const wrong = done.length - ok;
      const pct = done.length ? Math.round(ok / done.length * 100) : 0;
      let cat = '<span class="badge">-</span>';
      if (done.length) cat = pct >= 70 ? '<span class="badge badge-green">Mudah</span>' : (pct >= 35 ? '<span class="badge badge-amber">Sedang</span>' : '<span class="badge badge-red">Sukar</span>');
      const dt = Object.entries(dist).map(([k, v]) => '<span class="code-pill" style="font-size:11px;margin:2px;display:inline-block;">' + esc(k) + ': ' + v + '</span>').join(' ') || '<span class="muted">-</span>';
      const t = String(q.text || '');
      return '<tr><td><strong>#' + (idx + 1) + '</strong></td><td>' + PL.typeBadge(q.type) + '</td><td style="max-width:260px;">' + esc(t.slice(0, 95)) + (t.length > 95 ? '...' : '') + '</td>' +
        '<td><span class="code-pill" style="font-size:11.5px;">' + esc(PL.formatKey(q, rc.kunci[q.id])) + '</span></td>' +
        '<td style="color:#16a34a;font-weight:700;">' + ok + '</td><td style="color:#dc2626;font-weight:700;">' + wrong + '</td>' +
        '<td style="min-width:120px;"><div style="font-weight:700;font-size:12.5px;margin-bottom:3px;">' + pct + '%</div><div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%;"></div></div></td>' +
        '<td>' + cat + '</td><td>' + dt + '</td></tr>';
    }).join('');
  }

  function openStudentDetail(hid) {
    if (!rc) return;
    const r = rc.rows.find((x) => x.id === hid);
    if (!r) return;
    $('sdmTitle').textContent = 'Detail Jawaban: ' + r.data.nama + ' (Nilai: ' + r.nilai.toFixed(1) + ')';
    $('sdmBody').innerHTML = '<table><thead><tr><th>No</th><th>Tipe</th><th>Soal</th><th>Jawaban Siswa</th><th>Kunci</th><th>Status</th></tr></thead><tbody>' +
      rc.items.map((q, i) => {
        const ans = r.data.jawaban ? r.data.jawaban[q.id] : undefined;
        const ok = PL.evaluate(q, ans, rc.kunci[q.id]);
        const t = String(q.text || '');
        return '<tr><td>' + (i + 1) + '</td><td>' + PL.typeBadge(q.type) + '</td><td>' + esc(t.slice(0, 80)) + (t.length > 80 ? '...' : '') + '</td>' +
          '<td>' + PL.formatAnswer(q, ans) + '</td><td><strong>' + esc(PL.formatKey(q, rc.kunci[q.id])) + '</strong></td>' +
          '<td>' + (ok ? '<span class="badge badge-green">Benar</span>' : '<span class="badge badge-red">Salah</span>') + '</td></tr>';
      }).join('') + '</tbody></table>';
    openModal('studentDetailModal');
  }

  function exportResultsCSV() {
    if (!rc || !rc.rows.length) { alert('Belum ada data hasil. Klik "Tampilkan / Muat Hasil" lebih dulu.'); return; }
    const p = getPkg(rc.pid);
    const rows = [['No', 'Nama', 'Kelas', 'NISN', 'Username', 'Status', 'Benar', 'Total Soal', 'Nilai', 'Pelanggaran', 'Waktu Selesai']];
    rc.rows.forEach((r, i) => rows.push([i + 1, r.data.nama, r.data.kelas || '', r.data.nisn || '', r.data.username || '',
      r.data.selesai ? 'Selesai' : 'Belum selesai', r.benar, r.total, r.nilai.toFixed(2), r.data.pelanggaran || 0, r.data.selesai ? ts(r.data.selesaiPada) : '']));
    downloadCSV(rows, 'hasil_' + safeName(p ? p.judul : 'ujian') + '.csv');
  }

  async function releaseScores(flag) {
    if (!rc) { alert('Muat hasil lebih dulu.'); return; }
    const targets = rc.rows.filter((r) => r.data.selesai);
    if (!targets.length) { alert('Belum ada siswa yang selesai.'); return; }
    if (!confirm((flag ? 'Rilis nilai ke ' : 'Tarik kembali nilai dari ') + targets.length + ' siswa? (memakai ' + targets.length + ' penulisan dari kuota harian)')) return;
    try {
      for (let i = 0; i < targets.length; i += 400) {
        const b = writeBatch(db);
        targets.slice(i, i + 400).forEach((r) => {
          b.update(doc(db, 'hasil', r.id), flag
            ? { benar: r.benar, total: r.total, nilai: r.nilai, dirilis: true, dihitung: serverTimestamp() }
            : { dirilis: false, dihitung: serverTimestamp() });
        });
        await b.commit();
      }
      targets.forEach((r) => { r.data.dirilis = flag; });
      renderResultsView();
      showToast(flag ? 'Nilai dirilis. Siswa melihatnya di dashboard.' : 'Rilis nilai ditarik kembali.');
    } catch (e) { alert('Gagal: ' + friendlyError(e)); }
  }

  async function resetSingleResult(hid) {
    if (role !== 'admin') return;
    if (!confirm('Reset peserta ini? Sesi dan jawabannya dihapus; peserta bisa mengerjakan ulang dari awal.')) return;
    try {
      await deleteInChunks([doc(db, 'hasil', hid), doc(db, 'sesi', hid)]);
      if (rc) { rc.rows = rc.rows.filter((r) => r.id !== hid); if (rc.sesiCount) rc.sesiCount--; }
      renderResultsView();
      showToast('Peserta direset. Bisa mengerjakan ulang.');
    } catch (e) { alert('Gagal reset: ' + friendlyError(e)); }
  }

  async function resetAllResultsInPkg() {
    if (role !== 'admin') return;
    const pid = $('resultPkgSelect').value;
    if (!pid) return;
    if (!confirm('Reset SEMUA peserta pada paket ini? Seluruh sesi dan jawaban dihapus.')) return;
    try {
      const h = await getDocs(query(collection(db, 'hasil'), where('paketId', '==', pid)));
      const s = await getDocs(query(collection(db, 'sesi'), where('paketId', '==', pid)));
      const refs = h.docs.map((d) => d.ref).concat(s.docs.map((d) => d.ref));
      await deleteInChunks(refs);
      rc = null;
      await loadResults(true);
      showToast('Seluruh peserta pada paket ini direset (' + refs.length + ' dokumen dihapus).');
    } catch (e) { alert('Gagal reset: ' + friendlyError(e)); }
  }


  // ------------------------------------------------------------ ekspor analisis (CSV) & soal (PDF lewat cetak browser)
  function exportAnalysisCSV() {
    if (!rc || !rc.items.length) { alert('Belum ada data. Klik "Tampilkan / Muat Hasil" lebih dulu.'); return; }
    const p = getPkg(rc.pid);
    const done = rc.rows.filter((r) => r.data.selesai);
    const rows = [['No', 'Tipe', 'Soal', 'Kunci', 'Peserta Selesai', 'Benar', 'Salah', 'Kosong', '% Ketuntasan', 'Kategori', 'Distribusi Jawaban']];
    rc.items.forEach((q, idx) => {
      let ok = 0, kosong = 0; const dist = {};
      done.forEach((r) => {
        const ans = r.data.jawaban ? r.data.jawaban[q.id] : undefined;
        if (PL.evaluate(q, ans, rc.kunci[q.id])) ok++;
        let k = 'Kosong';
        if (q.type === 'pg' && ans) k = ans;
        else if (q.type === 'pg_kompleks' && Array.isArray(ans) && ans.length) k = ans.slice().sort().join('+');
        else if (q.type === 'benar_salah' && Array.isArray(ans) && ans.some((x) => x)) k = ans.map((x) => x || '-').join('');
        if (k === 'Kosong') kosong++;
        dist[k] = (dist[k] || 0) + 1;
      });
      const pct = done.length ? Math.round(ok / done.length * 100) : 0;
      const cat = !done.length ? '-' : (pct >= 70 ? 'Mudah' : (pct >= 35 ? 'Sedang' : 'Sukar'));
      const plain = String(q.text || '').replace(/\s+/g, ' ').trim();
      rows.push([idx + 1, ({ pg: 'PG', pg_kompleks: 'PG Kompleks', benar_salah: 'Benar/Salah' })[q.type] || q.type, plain, PL.formatKey(q, rc.kunci[q.id]),
        done.length, ok, done.length - ok, kosong, pct, cat, Object.entries(dist).map(([k, v]) => k + ': ' + v).join(' | ')]);
    });
    downloadCSV(rows, 'analisis_soal_' + safeName(p ? p.judul : 'ujian') + '.csv');
  }

  // judul naskah pada kop PDF (ubah di sini bila jenis asesmennya berbeda)
  const JUDUL_NASKAH = 'ASESMEN SUMATIF AKHIR SEMESTER';
  const SINGKATAN_NASKAH = 'ASAS';

  async function exportPDF(withKey, pidArg) {
    const pid = pidArg || selectedPkgId;
    if (!pid) return;
    const w = window.open('', '_blank');      // dibuka langsung dari klik agar tidak diblokir pop-up
    if (!w) { alert('Pop-up diblokir browser. Izinkan pop-up untuk situs ini lalu klik lagi.'); return; }
    w.document.write('<p style="font:14px Arial;padding:20px">Menyiapkan naskah soal...</p>');
    const pkg = getPkg(pid) || {};
    try { if (qsPkg !== pid) await loadQuestions(pid); } catch (e) { w.close(); alert('Gagal memuat soal: ' + friendlyError(e)); return; }
    if (!qs.length) { w.close(); alert('Belum ada soal dalam paket ini.'); return; }
    let kopSrc = new URL('kop.png', location.href).href;
    try { const r = await fetch(kopSrc); if (r.ok) kopSrc = URL.createObjectURL(await r.blob()); } catch (e) { /* pakai alamat biasa */ }
    const pdfImg = (u) => (u ? '<img class="oi" src="' + esc(u) + '" referrerpolicy="no-referrer" />' : '');
    const body = qs.map((q, i) => {
      let opts = '', key = '';
      const OI = q.optionImages || {};
      if (q.type === 'pg') {
        opts = '<div class="opts">' + ['A', 'B', 'C', 'D'].filter((k) => (q.options || {})[k] || OI[k]).map((k) =>
          '<div class="opt' + (withKey && q.answer === k ? ' key' : '') + '"><b>' + k + '.</b> <span>' + PL.rich(q.options[k] || '') + pdfImg(OI[k]) + '</span></div>').join('') + '</div>';
        key = q.answer || '-';
      } else if (q.type === 'pg_kompleks') {
        opts = '<div class="opts">' + Object.keys(q.options || {}).filter((k) => q.options[k] || OI[k]).map((k) => {
          const isKey = (q.answers || []).includes(k);
          return '<div class="opt' + (withKey && isKey ? ' key' : '') + '"><b>' + (withKey && isKey ? '☑' : '☐') + ' ' + k + '.</b> <span>' + PL.rich(q.options[k] || '') + pdfImg(OI[k]) + '</span></div>';
        }).join('') + '</div>';
        key = (q.answers || []).slice().sort().join(', ') || '-';
      } else if (q.type === 'benar_salah') {
        opts = '<table class="bs"><thead><tr><th style="width:30px">No</th><th>Pernyataan</th>' + (withKey ? '<th style="width:70px">Kunci</th>' : '<th style="width:55px">Benar</th><th style="width:55px">Salah</th>') + '</tr></thead><tbody>' +
          (q.statements || []).map((st, j) => '<tr><td>' + (j + 1) + '</td><td>' + PL.rich(st.text || '') + pdfImg(st.gambar) + '</td>' +
            (withKey ? '<td class="c"><b>' + (st.answer === 'B' ? 'Benar' : 'Salah') + '</b></td>' : '<td class="c">☐</td><td class="c">☐</td>') + '</tr>').join('') + '</tbody></table>';
        key = (q.statements || []).map((st, j) => (j + 1) + ':' + (st.answer === 'B' ? 'B' : 'S')).join(' ');
      }
      const instr = q.type === 'pg' ? 'Pilih satu jawaban yang paling tepat.' : (q.type === 'pg_kompleks' ? 'Pilih lebih dari satu jawaban yang benar.' : 'Tentukan Benar atau Salah untuk setiap pernyataan.');
      return '<div class="q"><div class="qn">' + (i + 1) + '.</div><div class="qb"><div class="ins">' + instr + '</div>' +
        '<div class="qt">' + PL.rich(q.text) + '</div>' +
        (q.gambar ? '<img src="' + esc(q.gambar) + '" referrerpolicy="no-referrer" />' : '') +
        (q.text2 ? '<div class="qt">' + PL.rich(q.text2) + '</div>' : '') + opts +
        (withKey ? '<div class="kk">Kunci: ' + esc(key) + '</div>' : '') + '</div></div>';
    }).join('');
    let keyTable = '';
    if (withKey) {
      keyTable = '<div class="pb"><h3>Rekap Kunci Jawaban</h3><table class="kt"><thead><tr><th>No</th><th>Tipe</th><th>Kunci</th></tr></thead><tbody>' +
        qs.map((q, i) => '<tr><td>' + (i + 1) + '</td><td>' + esc(({ pg: 'PG', pg_kompleks: 'PG Kompleks', benar_salah: 'Benar/Salah' })[q.type] || q.type) + '</td><td>' +
          esc(q.type === 'pg' ? (q.answer || '-') : q.type === 'pg_kompleks' ? ((q.answers || []).slice().sort().join(', ') || '-') : (q.statements || []).map((st, j) => (j + 1) + ':' + (st.answer === 'B' ? 'Benar' : 'Salah')).join(' | ')) + '</td></tr>').join('') + '</tbody></table></div>';
    }
    const title = (withKey ? 'Soal dan Kunci - ' : 'Soal - ') + (pkg.judul || 'Paket');
    const tMulai = PL.tsMs(pkg.mulaiAt), tSelesai = PL.tsMs(pkg.selesaiAt);
    const ref = new Date(tMulai || Date.now());
    const bln = ref.getMonth(), thn = ref.getFullYear();
    const ganjil = bln >= 6;
    const judulNaskah = JUDUL_NASKAH + ' (' + SINGKATAN_NASKAH + ') ' + (ganjil ? 'I' : 'II');
    const tahunAjaran = (ganjil ? thn + '/' + (thn + 1) : (thn - 1) + '/' + thn);
    const tglF = (ms, wd) => new Date(ms).toLocaleDateString('id-ID', { weekday: wd ? 'long' : undefined, day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Jakarta' });
    let hariTgl = '................................';
    if (tMulai) {
      hariTgl = tglF(tMulai, true);   // hanya tanggal mulai
    }
    const mapelTxt = String(pkg.mapel || '').toUpperCase() + (pkg.agamaTarget ? ' (' + String(pkg.agamaTarget).toUpperCase() + ')' : '');
    const kelasTxt = PL.kelasLabel(pkg.kelasTarget);
    const html = '<!doctype html><html lang="id"><head><meta charset="utf-8"><title>' + esc(title) + '</title>' +
      '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.9/dist/katex.min.css">' +
      '<style>@page{size:A4;margin:16mm 14mm}body{font:12.5pt/1.45 "Times New Roman",serif;color:#000;margin:0}' +
      '.bar{position:sticky;top:0;background:#1e3a8a;color:#fff;padding:8px 14px;font:14px Arial,sans-serif}.bar button{margin-left:10px;padding:6px 12px;border:0;border-radius:6px;cursor:pointer;font-weight:700}' +
      '@media print{.bar{display:none}}.wrap{padding:10px 18px}' +
      '.kop{display:block;width:100%;margin:0 0 6px}.ttl{text-align:center;font-weight:700;font-size:13pt;line-height:1.35;margin:6px 0 8px}.kj{font:bold 10.5pt Arial,sans-serif;margin-top:4px;color:#166534}.mt{border-collapse:collapse;margin:0 auto 12px;font-size:12.5pt}.mt td{padding:1px 6px 1px 0;vertical-align:top}' +
      '.idn{margin:0 0 12px;font-size:11pt;text-align:center}.q{display:flex;gap:8px;margin:0 0 12px;break-inside:avoid}.qn{flex:0 0 26px;font-weight:700;text-align:right}.qb{flex:1;min-width:0}' +
      '.ins{font:italic 9.5pt Arial,sans-serif;color:#555;margin-bottom:2px}.qt{white-space:pre-wrap;margin-bottom:4px}img{max-width:100%;max-height:70mm;display:block;margin:4px 0}img.oi{max-height:38mm;margin:3px 0}' +
      '.opts{margin-top:3px}.opt{display:flex;gap:6px;margin:1px 0}.opt.key{font-weight:700;text-decoration:underline}' +
      '.bs,.kt{border-collapse:collapse;width:100%;margin-top:4px;font-size:11.5pt}.bs th,.bs td,.kt th,.kt td{border:1px solid #000;padding:3px 6px;vertical-align:top}.bs .c{text-align:center}' +
      '.kk{margin-top:3px;font:bold 10.5pt Arial,sans-serif;color:#166534}.pb{break-before:page}.pb h3{text-align:center}</style></head><body>' +
      '<div class="bar">Pratinjau cetak. Pada jendela cetak pilih <b>Simpan sebagai PDF</b>. <button onclick="window.print()">Cetak / Simpan PDF</button></div>' +
      '<div class="wrap"><img class="kop" src="' + esc(kopSrc) + '" alt="">' +
      (withKey ? '<div class="kj" style="text-align:center;margin:4px 0 8px">NASKAH SOAL DAN KUNCI JAWABAN</div>' : '<div style="height:8px"></div>') +
      '<table class="mt"><tr><td>Mata Pelajaran</td><td>:</td><td>' + esc(mapelTxt) + '</td></tr>' +
      '<tr><td>Kelas</td><td>:</td><td>' + esc(kelasTxt) + '</td></tr>' +
      '<tr><td>Hari dan Tanggal</td><td>:</td><td>' + esc(hariTgl) + '</td></tr>' +
      '<tr><td>Alokasi Waktu</td><td>:</td><td>' + esc(pkg.durasi || '-') + ' menit</td></tr></table>' +
      (withKey ? '' : '<div class="idn">Nama: ........................................ &nbsp; Kelas: ............ &nbsp; No. Absen: ......</div>') +
      body + keyTable + '</div>' +
      '<script>window.addEventListener("load",function(){setTimeout(function(){window.print()},900)})<\/script></body></html>';
    w.document.open(); w.document.write(html); w.document.close();
  }

  // ------------------------------------------------------------ antarmuka bagi laman
  const api = {
    openPackageModal, savePackage, releaseNewToken, quickEditPin, togglePkgActive, deletePackage,
    openQuestionManager, closeQuestionManager, openQuestionModal, renderQuestionTypeFields, saveQuestion, deleteQuestion,
    openImportModal, processImportFile, openPreviewModal, previewPkg, renderPreviewBody,
    switchResultSubTab, openStudentDetail, exportResultsCSV, exportAnalysisCSV, exportPDF, releaseScores, resetSingleResult, resetAllResultsInPkg,
    loadResultsClick: () => loadResults(true), onResultPkgChange: () => { rc = null; renderResultsView(); },
    closeModal, openModal,
    downloadTemplate, downloadTemplateWord
  };
  return {
    api, loadPackages, renderPackages, refreshPackages, populateResultPkgSelect, renderResultsView,
    getPkgs: () => pkgs, getTokens: () => tokenMap, refreshQuestionManager: () => { if (selectedPkgId) renderQuestionManager(); },
    getSelected: () => selectedPkgId
  };
}
