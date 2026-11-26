// Startup file untuk hosting Node.js runner (Phusion Passenger / CloudLinux "Setup Node.js App").
// Passenger memuat startup file dengan require(); proyek ini ES module, jadi file CommonJS ini memuat server.js lewat
// import() lalu menjalankannya. Lokal tetap pakai `npm start` (node server.js). Lihat docs/PANDUAN-HOSTING.md.
import('./server.js')
  .then((m) => m.run())
  .catch((err) => {
    console.error('Gagal memuat server.js:', err);
    process.exit(1);
  });
