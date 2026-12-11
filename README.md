# RAILSAFE-EH

Konsol deteksi kemiringan lereng di koridor rel dengan tampilan panel mikrokontroler industrial. Deviasi sudut lereng dihitung dari pembacaan pitch dan roll sensor. Ambang 2° dan 5° adalah ambang prototipe. Dashboard menampilkan status per sektor, tren kemiringan dan tegangan superkapasitor, aktivitas transmisi, simulator sensor, serta log yang dapat diunduh sebagai CSV.

## Struktur antarmuka operator

Tampilan berbahasa Inggris memiliki enam layar: **Overview**, **Route map**, **Channel detail**, **Diagnostics**, **Event log**, dan **Simulator**. Status sistem tetap tersedia di setiap layar. Saat bahaya dikonfirmasi, indikator tetap aktif hingga pembacaan kembali di bawah ambang. Bahaya di kanal baru memerlukan konfirmasi ulang.

Hierarki tampilan dan navigasi mengacu pada prinsip [ISA-101.01-2015](https://www.isa.org/standard/isa-101-01). Penerapan ini terbatas pada desain antarmuka prototipe dan belum melalui penilaian kesesuaian formal.

## Peta rute Jawa Barat

Buka **Route map** untuk melihat skema Ciganea–Padalarang–Bandung–Cicalengka–Leles. Enam modul WJ-01 hingga WJ-06 merupakan penempatan simulasi di ruas antarestasiun. Penanda membuka ringkasan status dan tautan ke detail kanal. Skema tidak berskala dan tidak menetapkan titik pemasangan di lapangan.

Topologi dasar diadaptasi dari [Railway Manager](https://github.com/algorivan/railway-manager/blob/7a9c651f838aa64f1232cff946d8c62078af32a6/src/sim/javaData.ts). Urutan stasiun antara dilengkapi dari [Gapeka Jawa, KP DJKA 116 Tahun 2026](https://djka.kemenhub.go.id/uploads/202611/KP%20DJKA%20116%20TAHUN%202026%20GAPEKA%20JAWA.pdf#page=27).

## Menjalankan proyek

Buka `index.html` di browser untuk menjalankan simulasi lokal. Frontend menggunakan HTML, CSS, dan JavaScript tanpa proses build atau dependensi tambahan.

## Telemetri langsung

Untuk menghubungkan perangkat, sajikan ketiga file frontend dari origin yang sama dengan backend RAILSAFE-EH. Frontend membaca status awal dari `GET /api/state` dan menerima pembaruan melalui `GET /api/stream` (Server-Sent Events). Simulator dapat mengirim paket uji menggunakan `POST /api/telemetry` saat terhubung. Gunakan mode lokal saat ingin menguji simulator tanpa mengirim data ke backend.

Repo ini berisi frontend. Layanan backend dan firmware disediakan oleh proyek perangkat yang terpisah.
