# Pundak

Sistem Layanan & Operasional Program Studi berbasis Node.js, Express, dan PostgreSQL.

## Struktur

- `index.html` - entry aplikasi, markup, styling, data UI, dan logika JavaScript.
- `server.js` - server Express, API akun, serta koneksi dan inisialisasi PostgreSQL.
- `scripts/migrate-sqlite-to-postgres.js` - alat impor satu kali dari backup SQLite.
- `.env.example` - contoh konfigurasi aplikasi dan koneksi database.

## Menjalankan Lokal

1. Buat database PostgreSQL dan isi `DATABASE_URL` pada environment.
2. Jalankan `npm install`, lalu `npm start`.
3. Buka `http://127.0.0.1:5500/`.

Server membuka port dari `PORT` (default `5500`) dan membuat skema PostgreSQL saat startup. `PGSSL=true` mengaktifkan TLS; sertifikat tetap diverifikasi kecuali `PGSSL_REJECT_UNAUTHORIZED=false` diatur secara sengaja.

## PostgreSQL dan Dokploy

Atur `DATABASE_URL` pada environment aplikasi Dokploy agar menunjuk ke database PostgreSQL. Jika service PostgreSQL berada di project/network yang sama, gunakan alamat internal yang disediakan Dokploy/provider. Jangan simpan connection string di repository. Atur `ADMIN_USERNAME` dan `ADMIN_PASSWORD` sebagai secret environment; ganti kredensial bootstrap bawaan sebelum membuka aplikasi ke publik.

### Mengimpor backup SQLite

1. Unduh/ekspor sendiri backup SQLite yang akan dimigrasikan dan simpan di workspace target. Jangan mengubah service atau volume deployment lama untuk menyiapkan file ini.
2. Gunakan database PostgreSQL baru dan kosong. Skrip menolak target yang sudah memiliki tabel.
3. Atur `DATABASE_URL` dan `SQLITE_BACKUP_PATH` langsung pada environment mesin yang menjalankan impor; jangan menaruh secret di Git atau mengirimkannya melalui chat.
4. Jalankan `npm install` agar dependensi alat impor tersedia, lalu `npm run migrate:sqlite`.
5. Skrip memvalidasi tabel dan kolom, menyalin semua baris di dalam satu transaksi, menyelaraskan sequence ID, lalu menampilkan jumlah baris per tabel. Jika proses gagal, transaksi impor dibatalkan.

Jalankan alat impor dari mesin yang dapat membaca backup SQLite dan mengakses PostgreSQL. Proses ini hanya membaca file SQLite; target PostgreSQL harus khusus untuk migrasi ini.

Fitur **Analisis Judul** mendukung Gemini dan VPS AI; pilih provider melalui variabel `AI_PROVIDER` (`gemini` atau `vps`). Gemini menjadi default jika variabel belum diatur. Untuk memakai VPS AI, isi `VPS_AI_KEY` lalu atur `AI_PROVIDER=vps` pada environment aplikasi. Provider ini memakai default `VPS_AI_BASE_URL=https://my.hostingmurah.co.id/api/v1` dan `VPS_AI_MODEL=gemini-35` (dapat disesuaikan dengan ID model yang tersedia pada VPS). Keduanya menggunakan satu permintaan per analisis dan format ringkas yang sama: kelompok judul identik/mirip, persentase kemiripan, alasan, dan rekomendasi. Gemini langsung menggunakan model default `gemini-4-hydrogen` (dapat diubah melalui `GEMINI_MODEL`), Interactions API dengan reasoning `low`, structured JSON, batas output 8.192 token, dan `store=false`. VPS AI meminta respons JSON secara eksplisit, membatasi output hingga 8.000 token, dan membatasi hasil hingga 20 kelompok. Tier gratis Gemini langsung dapat memiliki batas kuota lebih rendah; VPS AI dapat dipilih dengan `AI_PROVIDER=vps` jika kuota Gemini langsung habis. Jangan menaruh token/API key di kode frontend atau membagikannya.

Riwayat **Analisis Judul** disimpan di PostgreSQL server, dapat dibuka dan dihapus oleh pengguna yang masuk ke aplikasi, serta dibatasi hingga 100 analisis terbaru. Setelah pembaruan yang menambahkan token sesi server, pengguna dengan sesi browser lama perlu masuk kembali satu kali.

Sesi aplikasi disimpan di `sessionStorage` browser dan divalidasi ulang dari status akun PostgreSQL saat refresh. Logout mengubah status sesi database dan menghapus sesi browser.

Variabel `ADMIN_USERNAME` dan `ADMIN_PASSWORD` dipakai untuk sinkronisasi akun Operator/Staf saat server mulai. Jika variabel belum ada, gunakan username `operator` dan password `123456`.

Pada database yang benar-benar baru, akun bootstrap awal:

- Kaprodi: `kaprodi` / `123456`
- Operator: `operator` / `123456`

Password disimpan sebagai bcrypt hash. Data akun CRUD menggunakan tabel PostgreSQL `accounts`.

Data mahasiswa, dosen, instansi, workflow, survei, dan log aktivitas tidak diisi dengan data contoh. Record lama yang memiliki ID fixture demo dibersihkan satu kali saat migrasi inisialisasi aplikasi.

## Kotak Sampah

Data akun nonaktif, dosen, instansi PPL, respons survei, dan pengajuan KKN/Sempro/Sidang Akhir yang dihapus disimpan di tab **Pengaturan > Kotak Sampah**. Data dapat dipulihkan atau dihapus permanen. Pemulihan akun meminta kata sandi baru. Kotak Sampah tersimpan pada tabel PostgreSQL `app_state`.

## API Utama

- `GET /api/health`
- `POST /api/auth/login`
- `GET /api/accounts`
- `POST /api/accounts`
- `PUT /api/accounts/:id`
- `PATCH /api/accounts/:id/status`
- `PUT /api/accounts/:id/password`
- `DELETE /api/accounts/:id`

## Route Halaman

- `/dashboard`
- `/ppl`
- `/kkn`
- `/uji-komprehensif`
- `/pengajuan-judul`
- `/sempro`
- `/sidang-akhir`
- `/persuratan`
- `/laporan`
- `/data-mahasiswa`
- `/data-dosen`
- `/pengaturan`

## Identitas dan Data Dosen

- Identitas Kampus dan Identitas Prodi tersimpan pada tabel PostgreSQL `campus_identity` dan `prodi_identity`.
- Logo Prodi disimpan sebagai Data URL pada PostgreSQL dan dipasang otomatis sebagai favicon aplikasi.
- Data Dosen tersimpan pada tabel PostgreSQL `lecturers` dengan kode status AA–TW.
- Data Mahasiswa tersimpan pada tabel PostgreSQL `mahasiswa` dengan status dropdown termasuk Aktif, Lulus, Mutasi, Wafat, dan opsi status lain.
- Halaman Data Mahasiswa tidak memiliki panel filter kategori; tabel hanya menampilkan checkbox, nomor urut, nama, NIM, status, dan aksi.
- Import CSV/XLS/XLSX menggunakan library SheetJS yang dimuat dari CDN; template Excel dapat diunduh langsung dari modal Import.

## Dosen Pembimbing Akademik

- Form admin dan portal Pengajuan Judul memilih DPA dari Data Dosen. Pencarian mulai setelah tiga karakter dan hanya menerima dosen aktif dengan nama serta NIDN.

Root `/` dialihkan ke `/dashboard`. Route tidak dikenal juga dialihkan ke `/dashboard`.

## Pemeriksaan Browser

1. Tekan `F12` atau `Ctrl+Shift+I`.
2. Pilih tab **Console** untuk memeriksa pesan error JavaScript/CDN.
3. Pilih tab **Network** dan aktifkan **Disable cache** untuk memastikan Tailwind, Google Fonts, dan Lucide berhasil dimuat.
4. Uji menu, modal, import/template Excel, filter, animasi perpindahan halaman, dan tampilan desktop/mobile.

Jangan ubah alur workflow yang ada tanpa verifikasi pada role Kaprodi dan Staf Prodi.
