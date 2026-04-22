"""
=============================================================================
  WebSocket Server — Real-time Telemetry Relay
=============================================================================
  Fungsi utama:
    1. Menerima koneksi dari ESP32 di endpoint /esp
    2. Menerima koneksi dari Browser (Dashboard) di endpoint /ui
    3. Mem-forward data telemetri dari ESP32 ke semua Browser
    4. Mem-forward perintah (CMD:...) dari Browser ke ESP32
    5. Merekam data ke file CSV saat perintah REC:start/stop diterima
    6. Data dikirim ke browser secara batch setiap 250ms untuk efisiensi
=============================================================================
"""

import asyncio
import datetime
import os

import websockets

# =============================================================================
# Konfigurasi Server
# =============================================================================

WS_HOST = "0.0.0.0"       # Bind ke semua interface agar bisa diakses dari WiFi
WS_PORT = 8765             # Port WebSocket server
BATCH_INTERVAL = 0.25      # Interval pengiriman batch ke browser (250ms)

# =============================================================================
# State Global
# =============================================================================

# Set untuk menyimpan semua koneksi browser (UI) yang aktif
ui_clients: set = set()

# Referensi ke koneksi ESP32 (hanya 1 ESP32 yang diizinkan terhubung)
esp_client = None

# Buffer untuk menampung data telemetri sebelum dikirim ke browser
data_buffer: list[str] = []

# Lock untuk akses thread-safe ke data_buffer
buffer_lock = asyncio.Lock()

# Header telemetri yang diterima dari ESP32 (dikirim sekali saat koneksi)
header_line: str | None = None

# --- State Rekaman CSV ---
is_recording = False           # Apakah sedang merekam?
csv_file = None                # File object untuk rekaman CSV
recording_has_header = False   # Apakah header sudah ditulis ke file CSV?


# =============================================================================
# Handler: ESP32 (/esp)
# =============================================================================
async def handle_esp(websocket):
    """
    Menangani koneksi dari ESP32.
    - Menerima pesan HEADER sekali di awal koneksi.
    - Menerima data frame CSV secara kontinu (~100 Hz).
    - Menyimpan data ke buffer untuk dikirim ke browser.
    - Menulis data ke file CSV jika sedang merekam.
    """
    global esp_client, header_line, is_recording, csv_file, recording_has_header

    esp_client = websocket
    print(f"[ESP32] Terhubung dari {websocket.remote_address}")

    try:
        async for message in websocket:
            # --- Pesan HEADER: dikirim sekali saat ESP32 pertama terhubung ---
            if message.startswith("HEADER:"):
                header_line = message[7:]  # Ambil bagian setelah "HEADER:"
                print(f"[ESP32] Header diterima: {header_line}")

                # Kirim header ke semua browser yang sudah terhubung
                if ui_clients:
                    header_msg = f"HEADER:{header_line}"
                    websockets.broadcast(ui_clients, header_msg)
                continue

            # --- Pesan DATA: frame CSV (millis,val1,val2,...) ---
            async with buffer_lock:
                data_buffer.append(message)

            # Tulis ke file CSV jika sedang merekam
            if is_recording and csv_file:
                # Tulis header ke CSV jika belum
                if not recording_has_header and header_line:
                    csv_file.write(header_line + "\n")
                    recording_has_header = True
                csv_file.write(message + "\n")
                csv_file.flush()  # Flush segera agar data tidak hilang

    except websockets.exceptions.ConnectionClosed:
        print(f"[ESP32] Koneksi terputus")
    finally:
        esp_client = None


# =============================================================================
# Handler: Browser/Dashboard (/ui)
# =============================================================================
async def handle_ui(websocket):
    """
    Menangani koneksi dari Browser (Dashboard).
    - Mengirim header telemetri saat browser pertama terhubung.
    - Menerima perintah CMD:... dan meneruskan ke ESP32.
    - Menerima perintah REC:start/stop untuk kontrol rekaman CSV.
    """
    global is_recording, csv_file, recording_has_header

    # Tambahkan ke set klien UI
    ui_clients.add(websocket)
    print(f"[UI] Browser terhubung dari {websocket.remote_address} "
          f"(total: {len(ui_clients)})")

    try:
        # Kirim header yang sudah ada ke browser baru (jika ESP32 sudah mengirim)
        if header_line:
            await websocket.send(f"HEADER:{header_line}")

        # Loop menerima pesan dari browser
        async for message in websocket:
            print(f"[UI] Pesan diterima: {message}")

            # --- Perintah REKAMAN ---
            if message == "REC:start":
                if not is_recording:
                    # Buat nama file dengan timestamp
                    timestamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
                    # Simpan file CSV di folder 'recordings' (buat jika belum ada)
                    recordings_dir = os.path.join(
                        os.path.dirname(os.path.abspath(__file__)), "recordings"
                    )
                    os.makedirs(recordings_dir, exist_ok=True)
                    filepath = os.path.join(recordings_dir,
                                            f"recording_{timestamp}.csv")

                    csv_file = open(filepath, "w", encoding="utf-8")
                    is_recording = True
                    recording_has_header = False
                    print(f"[REC] Mulai merekam ke: {filepath}")

                    # Broadcast status rekaman ke semua browser
                    websockets.broadcast(ui_clients, "REC:started")
                continue

            if message == "REC:stop":
                if is_recording:
                    is_recording = False
                    if csv_file:
                        csv_file.close()
                        csv_file = None
                    recording_has_header = False
                    print("[REC] Rekaman dihentikan")

                    # Broadcast status rekaman ke semua browser
                    websockets.broadcast(ui_clients, "REC:stopped")
                continue

            # --- Perintah ke ESP32 (CMD:...) ---
            if message.startswith("CMD:"):
                command = message[4:]  # Ambil bagian setelah "CMD:"
                if esp_client:
                    try:
                        await esp_client.send(command)
                        print(f"[CMD] Dikirim ke ESP32: {command}")
                    except websockets.exceptions.ConnectionClosed:
                        print("[CMD] Gagal mengirim: ESP32 tidak terhubung")
                else:
                    print("[CMD] Tidak ada ESP32 yang terhubung")

    except websockets.exceptions.ConnectionClosed:
        print(f"[UI] Browser terputus (sisa: {len(ui_clients) - 1})")
    finally:
        ui_clients.discard(websocket)


# =============================================================================
# Task: Batch Sender — Kirim data ke browser setiap 250ms
# =============================================================================
async def batch_sender():
    """
    Task yang berjalan di background.
    Mengumpulkan data dari buffer dan mengirimnya ke semua browser
    setiap BATCH_INTERVAL detik (250ms).

    Format pengiriman: "DATA:<line1>\\n<line2>\\n..."
    Prefix "DATA:" memudahkan browser membedakan pesan data dari pesan lain.
    """
    while True:
        await asyncio.sleep(BATCH_INTERVAL)

        # Ambil semua data dari buffer secara atomic
        async with buffer_lock:
            if not data_buffer or not ui_clients:
                continue
            # Salin dan kosongkan buffer
            batch = data_buffer.copy()
            data_buffer.clear()

        # Gabung semua baris data menjadi satu pesan
        batch_message = "DATA:" + "\n".join(batch)

        # Broadcast ke semua browser yang terhubung
        websockets.broadcast(ui_clients, batch_message)


# =============================================================================
# Router: Memilih handler berdasarkan path URL
# =============================================================================
async def ws_router(websocket):
    """
    Router utama WebSocket.
    Menentukan handler berdasarkan path dari URL koneksi:
      - /esp  → handle_esp()  (untuk ESP32)
      - /ui   → handle_ui()   (untuk Browser/Dashboard)
    """
    # Pada websockets v16.0, path diakses melalui websocket.request.path
    path = websocket.request.path

    if path == "/esp":
        await handle_esp(websocket)
    elif path == "/ui":
        await handle_ui(websocket)
    else:
        print(f"[ROUTER] Path tidak dikenal: {path}")
        await websocket.close(1008, f"Path tidak valid: {path}")


# =============================================================================
# Main: Jalankan Server
# =============================================================================
async def main():
    """
    Entry point utama.
    Menjalankan WebSocket server dan batch sender secara bersamaan.
    """
    # Jalankan batch_sender sebagai background task
    asyncio.create_task(batch_sender())

    # Mulai WebSocket server
    # ping_interval & ping_timeout menjaga koneksi tetap hidup
    async with websockets.serve(
        ws_router,
        WS_HOST,
        WS_PORT,
        ping_interval=20,      # Kirim ping setiap 20 detik
        ping_timeout=20,       # Timeout jika pong tidak diterima dalam 20 detik
        max_size=2**20,        # Ukuran pesan maksimum: 1 MB
    ):
        print(f"╔══════════════════════════════════════════════════╗")
        print(f"║   WebSocket Server Berjalan                      ║")
        print(f"║   Alamat  : ws://{WS_HOST}:{WS_PORT}              ║")
        print(f"║   ESP32   : ws://<IP>:{WS_PORT}/esp              ║")
        print(f"║   Browser : ws://<IP>:{WS_PORT}/ui               ║")
        print(f"╚══════════════════════════════════════════════════╝")
        print(f"\nTekan Ctrl+C untuk menghentikan server.\n")

        # Jalankan selamanya (sampai Ctrl+C)
        await asyncio.Future()


# Entry point
if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        print("\n[SERVER] Dihentikan oleh pengguna.")
