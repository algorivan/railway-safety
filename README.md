# RAILSAFE-EH

Konsol deteksi kemiringan lereng di koridor rel dengan tampilan panel mikrokontroler industrial. Deviasi sudut lereng dihitung dari pembacaan pitch dan roll sensor. Ambang 2° dan 5° adalah ambang prototipe. Dashboard menampilkan status per sektor, tren kemiringan dan tegangan superkapasitor, aktivitas transmisi, simulator sensor, serta log yang dapat diunduh sebagai CSV.

## Menjalankan proyek

Buka `index.html` di browser untuk menjalankan simulasi lokal. Frontend menggunakan HTML, CSS, dan JavaScript tanpa proses build atau dependensi tambahan.

## Telemetri langsung

Untuk menghubungkan perangkat, sajikan ketiga file frontend dari origin yang sama dengan backend RAILSAFE-EH. Frontend membaca status awal dari `GET /api/state` dan menerima pembaruan melalui `GET /api/stream` (Server-Sent Events). Simulator dapat mengirim paket uji menggunakan `POST /api/telemetry` saat terhubung. Gunakan mode lokal saat ingin menguji simulator tanpa mengirim data ke backend.

Repo ini berisi frontend. Layanan backend dan firmware disediakan oleh proyek perangkat yang terpisah.
