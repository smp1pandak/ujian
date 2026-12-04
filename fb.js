/* PansaExam - pembungkus Firebase (dimuat sebagai modul ES oleh ketiga laman).
   SDK dimuat dari CDN resmi Google (gstatic), tidak memakai kuota Firebase Hosting. */
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, updatePassword, deleteUser, EmailAuthProvider, reauthenticateWithCredential,
  signOut, onAuthStateChanged, setPersistence, browserSessionPersistence, browserLocalPersistence
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";
import {
  initializeFirestore, doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit, writeBatch, serverTimestamp, Timestamp, getCountFromServer
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import { firebaseConfig, EMAIL_DOMAIN, NAMA_SEKOLAH, SIMPAN_TIAP_DETIK } from "./firebase-config.js?v=20261204b";

export const configOk = !!firebaseConfig.apiKey && !/ISI_/.test(JSON.stringify(firebaseConfig));
export { NAMA_SEKOLAH, SIMPAN_TIAP_DETIK };

const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// Deteksi otomatis jaringan sekolah yang memblokir WebChannel -> pakai long polling
export const db = initializeFirestore(app, { experimentalAutoDetectLongPolling: true });

export {
  doc, collection, getDoc, getDocs, setDoc, updateDoc, deleteDoc,
  query, where, orderBy, limit, writeBatch, serverTimestamp, Timestamp, getCountFromServer
};

export function emailOf(username) {
  const u = String(username || "").trim().toLowerCase();
  // Admin boleh mengetik email lengkap (mis. admin@sekolah.sch.id) bila akun dibuat di Console dengan email itu
  return u.indexOf("@") > 0 ? u : u + "@" + EMAIL_DOMAIN;
}

export async function loginWith(username, password, remember) {
  await setPersistence(auth, remember ? browserLocalPersistence : browserSessionPersistence);
  const cred = await signInWithEmailAndPassword(auth, emailOf(username), password);
  return cred.user;
}

export function currentEmail() { return auth.currentUser ? auth.currentUser.email : ""; }
export async function changeOwnPassword(oldPw, newPw) {
  const u = auth.currentUser;
  await reauthenticateWithCredential(u, EmailAuthProvider.credential(u.email, oldPw));
  await updatePassword(u, newPw);
}
export function logout() { return signOut(auth); }
export function onUser(cb) { return onAuthStateChanged(auth, cb); }

export async function getProfile(uid) {
  const s = await getDoc(doc(db, "users", uid));
  return s.exists() ? { uid: uid, ...s.data() } : null;
}

// ---- aplikasi kedua: supaya admin tidak ikut logout saat membuat akun orang lain ----
let secApp = null, secAuth = null;
function secondary() {
  if (!secApp) {
    secApp = initializeApp(firebaseConfig, "sekunder");
    secAuth = getAuth(secApp);
  }
  return secAuth;
}
export async function closeSecondary() {
  if (secAuth) { try { await signOut(secAuth); } catch (e) { /* abaikan */ } }
}

/** Buat akun login. Jika email sudah ada, coba masuk dengan password yang sama (agar impor bisa dilanjutkan). */
export async function createOrRecoverAccount(username, password) {
  const a = secondary();
  const email = emailOf(username);
  try {
    const c = await createUserWithEmailAndPassword(a, email, password);
    return { uid: c.user.uid, created: true };
  } catch (e) {
    if (e && e.code === "auth/email-already-in-use") {
      const c = await signInWithEmailAndPassword(a, email, password);
      return { uid: c.user.uid, created: false };
    }
    throw e;
  }
}

/** Hapus akun login (admin tahu password yang tersimpan). Gagal diam-diam bila password tidak cocok. */
export async function deleteAccount(username, password) {
  const a = secondary();
  const c = await signInWithEmailAndPassword(a, emailOf(username), password);
  await deleteUser(c.user);
}

/** Ganti username: buat akun baru, lalu hapus akun lama. Mengembalikan uid baru. */
export async function renameAccount(oldUsername, oldPassword, newUsername, newPassword) {
  const a = secondary();
  await signInWithEmailAndPassword(a, emailOf(oldUsername), oldPassword);   // pastikan password lama benar
  await signOut(a);
  const c = await createUserWithEmailAndPassword(a, emailOf(newUsername), newPassword);
  const uid = c.user.uid;
  await signOut(a);
  try { await deleteAccount(oldUsername, oldPassword); } catch (e) { /* akun lama tersisa di Authentication, tidak berbahaya */ }
  return uid;
}

/** Ganti password akun lain (admin tahu password lama yang tersimpan di profil). */
export async function changeOtherPassword(username, oldPassword, newPassword) {
  const a = secondary();
  const c = await signInWithEmailAndPassword(a, emailOf(username), oldPassword);
  await updatePassword(c.user, newPassword);
  await signOut(a);
}

export function friendlyError(e) {
  const code = (e && (e.code || e.message)) || "";
  const c = String(code);
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return "Username atau password salah.";
  if (/too-many-requests/.test(c)) return "Terlalu banyak percobaan. Tunggu beberapa menit lalu coba lagi.";
  if (/network-request-failed|unavailable|offline/.test(c)) return "Tidak ada koneksi internet / server tidak terjangkau. Periksa sinyal lalu coba lagi.";
  if (/unauthorized-domain/.test(c)) return "Domain situs ini belum diizinkan di Firebase (Authentication > Settings > Authorized domains).";
  if (/permission-denied|insufficient permissions/i.test(c)) return "Akses ditolak oleh aturan keamanan (Rules). Pastikan Rules sudah di-Publish dan akun memiliki peran yang benar.";
  if (/resource-exhausted|quota/i.test(c)) return "Kuota harian Firebase gratis habis. Coba lagi setelah reset harian atau hubungi admin.";
  if (/weak-password/.test(c)) return "Password terlalu lemah (minimal 6 karakter).";
  if (/email-already-in-use/.test(c)) return "Username sudah dipakai akun lain.";
  if (/api-key-not-valid|invalid-api-key/.test(c)) return "Konfigurasi Firebase salah (apiKey). Periksa berkas firebase-config.js.";
  return "Terjadi kesalahan: " + (e && e.message ? e.message : c);
}
