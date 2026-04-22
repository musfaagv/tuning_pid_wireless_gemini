# 📡 Real-time Telemetry System

**ESP32 ↔ WebSocket Server ↔ Web Dashboard**

Sistem telemetri real-time di mana ESP32 mengirimkan data sensor melalui WiFi ke
WebSocket server di laptop, yang kemudian meneruskan data ke web dashboard untuk
visualisasi secara langsung (live).

![System Diagram](https://img.shields.io/badge/ESP32-WebSocket-blue?style=for-the-badge)
![Python](https://img.shields.io/badge/Python-3.10+-yellow?style=for-the-badge)
![uPlot](https://img.shields.io/badge/uPlot-Chart-green?style=for-the-badge)

---

## ✨ Fitur Utama

- **Streaming 100 Hz** — ESP32 mengirim data pada ~100 frame/detik
- **Batch Update 250ms** — Server mengirim data ke browser secara batch untuk efisiensi
- **Grafik Real-time** — Visualisasi uPlot dengan sliding window, pan, dan zoom
- **Tabel Data Live** — Menampilkan 20 frame data terakhir secara real-time
- **Rekaman CSV** — Rekam data langsung ke file `.csv` dari dashboard
- **Kirim Perintah** — Kirim perintah ke ESP32 langsung dari dashboard
- **Auto-Reconnect** — ESP32 dan Dashboard otomatis terhubung kembali jika koneksi terputus
- **Variabel Fleksibel** — Mendukung hingga 15 variabel (otomatis terdeteksi dari HEADER)

---

## 📁 Struktur Folder

```
project-root/
├── dashboard/                    # Web Dashboard (HTML/CSS/JS)
│   ├── index.html                #   Halaman utama dashboard
│   ├── style.css                 #   Styling (dark theme)
│   └── app.js                    #   Logika aplikasi (WebSocket, uPlot, kontrol)
│
├── server/                       # Python WebSocket Server
│   ├── server.py                 #   Server utama (relay + recording)
│   ├── requirements.txt          #   Dependencies Python
│   └── recordings/               #   Folder output rekaman CSV (otomatis dibuat)
│
├── pio_tuning_pid_wireless_gemini/  # ESP32 PlatformIO Project
│   ├── platformio.ini            #   Konfigurasi PlatformIO
│   └── src/
│       └── main.cpp              #   Kode utama ESP32
│
└── README.md                     # Dokumentasi ini
```

---

## 🌐 Arsitektur Jaringan

```
┌──────────────┐         WiFi          ┌──────────────────────┐
│    ESP32     │ ◄──────────────────►  │      Laptop          │
│  (Sensor)    │                        │                      │
│              │  ws://<IP>:8765/esp    │  ┌────────────────┐  │
│  WebSocket   ├───────────────────────►│  │ WebSocket      │  │
│  Client      │                        │  │ Server (:8765) │  │
│              │◄───────────────────────┤  │                │  │
│  (Perintah)  │    CMD dari Dashboard  │  └───────┬────────┘  │
└──────────────┘                        │          │           │
                                        │          │ broadcast │
                                        │          │ batch/250ms│
┌──────────────┐                        │  ┌───────▼────────┐  │
│   Browser    │  ws://<IP>:8765/ui     │  │                │  │
│  Dashboard   ├───────────────────────►│  │  /ui endpoint  │  │
│              │◄───────────────────────┤  │                │  │
│  http://<IP>:8000                     │  └────────────────┘  │
│              │◄───────────────────────┤                      │
│  (Halaman)   │   HTTP File Server     │  python -m           │
│              │                        │  http.server (:8000) │
└──────────────┘                        └──────────────────────┘
```

---

## 🚀 Langkah-Langkah Menjalankan Sistem

### Prasyarat

| Komponen | Requirement |
|----------|-------------|
| **ESP32** | ESP32 DevKitC V4 + PlatformIO |
| **Laptop** | Python 3.10+ |
| **Jaringan** | ESP32 dan Laptop di WiFi yang sama |
| **Browser** | Chrome / Firefox / Edge (modern) |

---

### Langkah 1: Siapkan Lingkungan Python

```bash
# 1a. Masuk ke folder project
cd /path/to/tuning_pid_wireless_gemini

# 1b. Buat virtual environment (jika belum ada)
python3 -m venv .venv

# 1c. Aktifkan virtual environment
source .venv/bin/activate          # Linux/Mac
# .venv\Scripts\activate           # Windows

# 1d. Install dependencies
pip install -r server/requirements.txt
```

---

### Langkah 2: Cari IP Address Laptop

IP laptop diperlukan untuk konfigurasi ESP32.

```bash
# Linux
hostname -I
# atau
ip addr show | grep "inet " | grep -v 127.0.0.1

# Windows
ipconfig

# Mac
ifconfig | grep "inet " | grep -v 127.0.0.1
```

Catat alamat IP laptop Anda (contoh: `192.168.1.100`).

---

### Langkah 3: Konfigurasi & Upload ESP32

1. **Buka project PlatformIO** di VS Code:
   ```
   Buka folder: pio_tuning_pid_wireless_gemini/
   ```

2. **Edit file `src/main.cpp`**, ubah konfigurasi WiFi dan server:
   ```cpp
   // Ganti dengan nama dan password WiFi Anda
   const char* ssid     = "NamaWiFiAnda";
   const char* password = "PasswordWiFiAnda";

   // Ganti dengan IP laptop Anda
   const char* ws_host = "192.168.1.100";
   ```

3. **Upload ke ESP32**:
   - Klik tombol **Upload (→)** di toolbar PlatformIO, atau
   - Jalankan: `pio run -t upload`

4. **Buka Serial Monitor** untuk melihat status koneksi:
   - Klik tombol **Monitor** di PlatformIO, atau
   - Jalankan: `pio device monitor`

   Output yang diharapkan:
   ```
   =================================
     ESP32 Telemetry Client
   =================================
   Menghubungkan ke WiFi: NamaWiFiAnda
   ........
   [WiFi] Terhubung!
   [WiFi] IP Address: 192.168.1.101
   [WS] Menghubungkan ke ws://192.168.1.100:8765/esp
   [WS] Terhubung ke: /esp
   [WS] Header terkirim
   ```

---

### Langkah 4: Jalankan WebSocket Server

```bash
# Pastikan virtual environment aktif
source .venv/bin/activate

# Jalankan server
python3 server/server.py
```

Output yang diharapkan:
```
╔══════════════════════════════════════════════════╗
║   WebSocket Server Berjalan                      ║
║   Alamat  : ws://0.0.0.0:8765                    ║
║   ESP32   : ws://<IP>:8765/esp                   ║
║   Browser : ws://<IP>:8765/ui                    ║
╚══════════════════════════════════════════════════╝

Tekan Ctrl+C untuk menghentikan server.

[ESP32] Terhubung dari ('192.168.1.101', 12345)
[ESP32] Header diterima: millis,sin_wave,cos_wave,random_val
```

---

### Langkah 5: Jalankan HTTP File Server (Terminal Terpisah)

Buka **terminal baru** (jangan tutup terminal server):

```bash
# Masuk ke folder dashboard
cd /path/to/tuning_pid_wireless_gemini/dashboard

# Jalankan HTTP server
python3 -m http.server 8000
```

Output:
```
Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...
```

---

### Langkah 6: Buka Dashboard di Browser

Buka browser dan navigasi ke:

```
http://<IP_LAPTOP>:8000
```

Contoh: `http://192.168.1.100:8000`

> **💡 Tips**: Gunakan IP laptop (bukan `localhost`) agar WebSocket bisa terhubung
> dari browser ke server. Jika membuka dari laptop yang sama, `localhost` juga bisa,
> tapi IP adalah cara paling aman.

---

## 🎛 Panduan Menggunakan Dashboard

### Kontrol Utama (Toolbar)

| Tombol | Fungsi |
|--------|--------|
| **⏸ Pause / ▶ Resume** | Bekukan/lanjutkan rendering grafik (data tetap dikumpulkan) |
| **🔍+ Zoom In** | Perkecil jumlah titik visible (lihat lebih detail) |
| **🔍− Zoom Out** | Perbesar jumlah titik visible (lihat lebih banyak data) |
| **⏺ Start/Stop Recording** | Mulai/hentikan rekaman data ke file CSV di server |
| **📤 Send** | Kirim perintah teks ke ESP32 |

### Panel Settings (Kanan)

- **Variable Visibility**: Centang/hilangkan centang untuk menampilkan/menyembunyikan
  variabel di grafik.
- **Y-Axis Scaling**:
  - **Auto**: Skala Y otomatis mengikuti data
  - **Manual**: Atur batas Min/Max secara manual, klik **Apply**
- **X-Axis Mode**:
  - **Frame Index**: Sumbu X berdasarkan urutan frame (0, 1, 2, ...)
  - **Time (ms)**: Sumbu X berdasarkan nilai `millis` dari ESP32
- **Visible Points**: Slider untuk mengatur jumlah titik data yang terlihat di grafik
  (juga mengontrol jumlah label sumbu X)

---

## 📝 Format Data

### HEADER (dikirim ESP32 sekali saat koneksi)
```
HEADER:millis,variableName1,variableName2,...,variableNameN
```

### Data Frame (dikirim ESP32 kontinu ~100 Hz)
```
millisValue,value1,value2,...,valueN
```

### Perintah Browser → ESP32
```
CMD:<string>        # Diteruskan ke ESP32 (tanpa prefix CMD:)
REC:start           # Dicegat server, mulai rekaman CSV
REC:stop            # Dicegat server, hentikan rekaman CSV
```

---

## 🔧 Kustomisasi untuk Proyek Anda

### Mengubah Variabel Telemetri

1. **Di ESP32 (`main.cpp`)**, ubah HEADER dan format data:
   ```cpp
   // Ubah HEADER sesuai variabel Anda
   webSocket.sendTXT("HEADER:millis,rpm,setpoint,error,pid_output");

   // Ubah data yang dikirim
   String dataString = String(currentMillis) + "," +
                       String(rpm, 2) + "," +
                       String(setpoint, 2) + "," +
                       String(error, 2) + "," +
                       String(pidOutput, 2);
   ```

2. Dashboard akan **otomatis menyesuaikan** — tidak perlu mengubah kode dashboard!

### Menangani Perintah dari Dashboard

Di `main.cpp`, tambahkan logika di bagian `case WStype_TEXT`:
```cpp
case WStype_TEXT:
    // Contoh: Kirim "SET_KP:1.5" dari dashboard
    if (strncmp((char*)payload, "SET_KP:", 7) == 0) {
        float kp = atof((char*)payload + 7);
        Serial.printf("KP diubah menjadi: %.2f\n", kp);
        // Terapkan ke PID controller...
    }
    break;
```

---

## ⚠️ Troubleshooting

### ESP32 tidak bisa terhubung ke server
- Pastikan ESP32 dan laptop di **jaringan WiFi yang sama**
- Pastikan IP laptop di `main.cpp` sudah **benar dan terkini**
- Pastikan **server sudah berjalan** sebelum ESP32 dinyalakan
- Cek firewall laptop — pastikan port **8765** tidak diblokir

### Dashboard tidak menampilkan data
- Pastikan **WebSocket server** sudah berjalan (`python3 server/server.py`)
- Pastikan membuka dashboard menggunakan **IP laptop** (bukan `localhost`) jika
  mengakses dari device lain
- Buka **DevTools Console (F12)** di browser untuk melihat pesan error
- Cek apakah status koneksi di header dashboard menunjukkan **"Connected"**

### Data terlihat lambat / tersendat
- Pastikan WiFi memiliki sinyal yang **kuat**
- Kurangi jumlah **Visible Points** di slider
- Gunakan mode **Frame Index** untuk sumbu X (lebih ringan)

### Recording tidak berfungsi
- Pastikan server memiliki **izin menulis** ke folder `server/recordings/`
- Periksa output terminal server untuk pesan error

---

## 📚 Teknologi yang Digunakan

| Komponen | Teknologi | Versi |
|----------|-----------|-------|
| **Mikrokontroler** | ESP32 DevKitC V4 | Arduino Core 3.3.7 |
| **WebSocket Client** | WebSockets by Markus Sattler | v2.7.2+ |
| **Server** | Python + websockets | Python 3.10, websockets 16.0 |
| **Dashboard** | Vanilla HTML/CSS/JS | - |
| **Chart Library** | uPlot | v1.6.31 (CDN) |

---

## 📄 Lisensi

Proyek ini bersifat open-source untuk keperluan edukasi dan pengembangan.
