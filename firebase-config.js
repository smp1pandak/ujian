// =====================================================================
//  PANSA UJIAN - KONFIGURASI FIREBASE  (satu-satunya berkas yang HARUS diedit)
//
//  Cara mengisi:
//   1. Buka https://console.firebase.google.com  -> pilih proyek "pansa-ujian"
//   2. Klik ikon roda gigi (Project settings) -> bagian "Your apps" -> aplikasi web
//   3. Salin nilai pada "firebaseConfig" ke bawah ini (ganti semua teks ISI_...)
//   4. Simpan, lalu unggah ulang berkas ini ke GitHub.
// =====================================================================
export const firebaseConfig = {
  apiKey: "AIzaSyAEbhiE-ereacAomQGswlZi6blZqtG0aTk",
  authDomain: "exam-pansa.firebaseapp.com",
  projectId: "exam-pansa",
  storageBucket: "exam-pansa.firebasestorage.app",
  messagingSenderId: "123617094170",
  appId: "1:123617094170:web:d40835eed1676bb493bfa3"
};

// Akhiran alamat email "palsu" untuk login username. Jangan diubah setelah akun dibuat.
export const EMAIL_DOMAIN = "pansa.exam";

// Nama sekolah (tampil di halaman login)
export const NAMA_SEKOLAH = "SMP Negeri 1 Pandak";

// Jarak simpan jawaban siswa ke server (detik). 300 = tiap 5 menit (hemat kuota gratis).
export const SIMPAN_TIAP_DETIK = 300;
