/* =============================================================================
   app.js — ESP32 Telemetry Dashboard Application Logic
   =============================================================================
   Mengelola:
     1. Koneksi WebSocket ke server (/ui endpoint)
     2. Parsing data telemetri (HEADER + DATA frames)
     3. Rendering grafik uPlot secara real-time
     4. Tabel data 20 frame terakhir
     5. Kontrol: Pause, Zoom, Recording, Command, Settings
   ============================================================================= */

// =============================================================================
// Konfigurasi
// =============================================================================

const WS_PORT = 8765;                            // Port WebSocket server
const RENDER_INTERVAL = 250;                      // Interval render UI (ms)
const TABLE_MAX_ROWS = 20;                        // Jumlah baris tabel
const RECONNECT_DELAY = 3000;                     // Delay reconnect (ms)

// Warna untuk setiap variabel (seri data) di grafik
// Palet warna cerah yang kontras di background gelap
const SERIES_COLORS = [
    "#06b6d4",  // cyan
    "#f43f5e",  // rose
    "#a78bfa",  // violet
    "#34d399",  // emerald
    "#fb923c",  // orange
    "#60a5fa",  // blue
    "#fbbf24",  // amber
    "#e879f9",  // fuchsia
    "#2dd4bf",  // teal
    "#f472b6",  // pink
    "#818cf8",  // indigo
    "#4ade80",  // green
    "#f87171",  // red-light
    "#38bdf8",  // sky
    "#c084fc",  // purple
];


// =============================================================================
// State Global
// =============================================================================

let ws = null;                       // WebSocket instance
let variableNames = [];              // Nama-nama variabel dari HEADER (tanpa millis)
let allVariableNames = [];           // Semua nama termasuk millis

// Data buffer — setiap elemen adalah array of numbers
// Format: allData[0] = [millis1, millis2, ...], allData[1] = [val1_1, val1_2, ...], ...
let allData = [];                    // Semua data yang diterima (tanpa batas)
let frameCount = 0;                  // Total frame yang diterima

// uPlot instance & konfigurasi
let plot = null;                     // uPlot instance
let plotOpts = null;                 // uPlot options (disimpan untuk re-init)

// State kontrol
let isPaused = false;                // Apakah rendering di-pause?
let isRecording = false;             // Apakah sedang merekam?
let visiblePoints = 500;             // Jumlah titik yang ditampilkan
let xAxisMode = "index";            // Mode sumbu X: "index" atau "millis"
let yScaleMode = "auto";            // Mode sumbu Y: "auto" atau "manual"
let yManualMin = -100;               // Batas bawah manual Y
let yManualMax = 100;                // Batas atas manual Y
let seriesVisibility = [];           // Boolean array, true = visible

// Statistik frame rate
let framesInLastSecond = 0;          // Penghitung frame per detik
let lastFpsUpdate = Date.now();      // Waktu terakhir update FPS

// Render timer
let renderTimerId = null;


// =============================================================================
// Referensi DOM Elements
// =============================================================================

const elConnectionStatus  = document.getElementById("connection-status");
const elStatusText        = document.querySelector("#connection-status .status-text");
const elFpsValue          = document.getElementById("fps-value");
const elTotalValue        = document.getElementById("total-value");
const elBtnPause          = document.getElementById("btn-pause");
const elBtnZoomIn         = document.getElementById("btn-zoom-in");
const elBtnZoomOut        = document.getElementById("btn-zoom-out");
const elBtnRecord         = document.getElementById("btn-record");
const elCmdInput          = document.getElementById("cmd-input");
const elBtnSendCmd        = document.getElementById("btn-send-cmd");
const elUplotWrapper      = document.getElementById("uplot-wrapper");
const elVisCheckboxes     = document.getElementById("visibility-checkboxes");
const elManualScaleInputs = document.getElementById("manual-scale-inputs");
const elYMin              = document.getElementById("y-min");
const elYMax              = document.getElementById("y-max");
const elBtnApplyScale     = document.getElementById("btn-apply-scale");
const elVisibleSlider     = document.getElementById("visible-points-slider");
const elVisibleValue      = document.getElementById("visible-points-value");
const elTableHead         = document.getElementById("table-head");
const elTableBody         = document.getElementById("table-body");


// =============================================================================
// WebSocket Connection
// =============================================================================

/**
 * Membuat koneksi WebSocket ke server.
 * Otomatis reconnect jika koneksi terputus.
 */
function connectWebSocket() {
    // Gunakan hostname dari URL browser (bukan hardcode IP)
    const wsUrl = `ws://${window.location.hostname}:${WS_PORT}/ui`;
    console.log(`[WS] Menghubungkan ke ${wsUrl}...`);

    ws = new WebSocket(wsUrl);

    // --- Event: Koneksi berhasil ---
    ws.onopen = () => {
        console.log("[WS] Terhubung!");
        elConnectionStatus.className = "status-badge connected";
        elStatusText.textContent = "Connected";
    };

    // --- Event: Koneksi terputus ---
    ws.onclose = () => {
        console.log("[WS] Terputus. Reconnect dalam " + RECONNECT_DELAY + "ms...");
        elConnectionStatus.className = "status-badge disconnected";
        elStatusText.textContent = "Disconnected";
        // Auto-reconnect
        setTimeout(connectWebSocket, RECONNECT_DELAY);
    };

    // --- Event: Error ---
    ws.onerror = (err) => {
        console.error("[WS] Error:", err);
        ws.close();  // Trigger onclose → reconnect
    };

    // --- Event: Pesan diterima dari server ---
    ws.onmessage = (event) => {
        const msg = event.data;

        // Pesan HEADER: definisi nama variabel
        if (msg.startsWith("HEADER:")) {
            handleHeader(msg.substring(7));
            return;
        }

        // Pesan DATA: batch data telemetri
        if (msg.startsWith("DATA:")) {
            handleDataBatch(msg.substring(5));
            return;
        }

        // Pesan status rekaman
        if (msg === "REC:started") {
            isRecording = true;
            updateRecordButton();
            return;
        }
        if (msg === "REC:stopped") {
            isRecording = false;
            updateRecordButton();
            return;
        }
    };
}


// =============================================================================
// Data Handling
// =============================================================================

/**
 * Memproses pesan HEADER dari ESP32.
 * Format: "millis,var1,var2,...,varN"
 * Inisialisasi semua struktur data dan UI berdasarkan header.
 */
function handleHeader(headerStr) {
    console.log("[DATA] Header diterima:", headerStr);

    // Parse nama variabel
    allVariableNames = headerStr.split(",");         // ["millis", "sin_wave", ...]
    variableNames = allVariableNames.slice(1);       // ["sin_wave", ...] (tanpa millis)

    // Reset semua data
    allData = [];
    for (let i = 0; i < allVariableNames.length; i++) {
        allData.push([]);  // Array kosong untuk setiap variabel
    }
    frameCount = 0;

    // Reset visibility (semua variabel visible secara default)
    seriesVisibility = variableNames.map(() => true);

    // Bangun UI
    buildVisibilityCheckboxes();
    buildTableHeader();
    initPlot();

    console.log(`[DATA] ${variableNames.length} variabel: ${variableNames.join(", ")}`);
}


/**
 * Memproses batch data dari server.
 * Format: "millis1,v1,v2\nmillis2,v1,v2\n..."
 * Setiap baris dipisahkan newline, setiap kolom dipisahkan koma.
 */
function handleDataBatch(batchStr) {
    const lines = batchStr.split("\n");
    let newFrames = 0;

    for (const line of lines) {
        if (!line) continue;  // Skip baris kosong

        const parts = line.split(",");
        // Pastikan jumlah kolom sesuai dengan header
        if (parts.length !== allVariableNames.length) continue;

        // Parse setiap nilai dan masukkan ke allData
        for (let i = 0; i < parts.length; i++) {
            allData[i].push(parseFloat(parts[i]));
        }

        frameCount++;
        newFrames++;
    }

    // Update statistik frame rate
    framesInLastSecond += newFrames;
}


// =============================================================================
// uPlot — Inisialisasi dan Rendering
// =============================================================================

/**
 * Membuat instance uPlot baru.
 * Dipanggil saat HEADER diterima atau saat pengaturan berubah (re-init).
 */
function initPlot() {
    // Hapus plot lama jika ada
    if (plot) {
        plot.destroy();
        plot = null;
    }

    // Bersihkan container
    elUplotWrapper.innerHTML = "";

    // Hitung ukuran chart berdasarkan container
    const containerRect = elUplotWrapper.getBoundingClientRect();
    const width = Math.max(containerRect.width - 10, 300);
    const height = Math.max(containerRect.height - 10, 300);

    // --- Konfigurasi Seri Data ---
    // Seri pertama (index 0 di uPlot) adalah sumbu X → tidak butuh konfigurasi khusus
    const series = [
        {
            label: xAxisMode === "millis" ? "Time (ms)" : "Frame",
        }
    ];

    // Tambahkan seri untuk setiap variabel
    for (let i = 0; i < variableNames.length; i++) {
        series.push({
            label: variableNames[i],
            stroke: SERIES_COLORS[i % SERIES_COLORS.length],
            width: 2,
            // Data point markers (titik kecil pada setiap data point)
            points: {
                show: true,
                size: 4,
                fill: SERIES_COLORS[i % SERIES_COLORS.length],
            },
            // Visibility berdasarkan pengaturan checkbox
            show: seriesVisibility[i],
        });
    }

    // --- Konfigurasi Sumbu ---
    const axes = [
        // Sumbu X
        {
            stroke: "#64748b",
            grid: {
                stroke: "rgba(148, 163, 184, 0.08)",
                width: 1,
            },
            ticks: {
                stroke: "rgba(148, 163, 184, 0.15)",
                width: 1,
            },
            font: "11px 'JetBrains Mono', monospace",
            labelFont: "12px 'Inter', sans-serif",
            // Format label sumbu X
            values: (u, vals) => vals.map(v => {
                if (xAxisMode === "millis") {
                    // Format waktu: tampilkan detik jika > 10000ms
                    if (Math.abs(v) >= 10000) {
                        return (v / 1000).toFixed(1) + "s";
                    }
                    return v.toFixed(0);
                }
                return v.toFixed(0);  // Frame index
            }),
        },
        // Sumbu Y
        {
            stroke: "#64748b",
            grid: {
                stroke: "rgba(148, 163, 184, 0.08)",
                width: 1,
            },
            ticks: {
                stroke: "rgba(148, 163, 184, 0.15)",
                width: 1,
            },
            font: "11px 'JetBrains Mono', monospace",
            labelFont: "12px 'Inter', sans-serif",
        },
    ];

    // --- Konfigurasi Skala ---
    const scales = {
        x: {
            time: false,  // Kita menggunakan data numerik, bukan timestamp
        },
        y: {},
    };

    // Jika mode manual, tetapkan range tetap
    if (yScaleMode === "manual") {
        scales.y.auto = false;
        scales.y.range = [yManualMin, yManualMax];
    }

    // --- Opsi uPlot ---
    plotOpts = {
        width: width,
        height: height,
        series: series,
        axes: axes,
        scales: scales,
        cursor: {
            // Aktifkan drag untuk pan (geser grafik)
            drag: {
                x: true,
                y: false,
                setScale: false,  // Drag = pan, bukan zoom
            },
            // Crosshair & tooltip
            points: {
                size: 6,
            },
        },
        legend: {
            show: true,
        },
    };

    // --- Buat data awal (minimal 1 titik agar uPlot tidak error) ---
    const initData = [[]];
    for (let i = 0; i < variableNames.length; i++) {
        initData.push([]);
    }

    // --- Buat instance uPlot ---
    plot = new uPlot(plotOpts, initData, elUplotWrapper);

    console.log("[PLOT] uPlot diinisialisasi:", width, "x", height);
}


/**
 * Update data pada grafik uPlot.
 * Dipanggil setiap RENDER_INTERVAL ms (kecuali di-pause).
 * Menggunakan sliding window berdasarkan visiblePoints.
 */
function updatePlot() {
    if (!plot || frameCount === 0) return;

    // Hitung range data yang akan ditampilkan (sliding window)
    const totalPoints = allData[0].length;
    const startIdx = Math.max(0, totalPoints - visiblePoints);
    const endIdx = totalPoints;

    // Bangun array data untuk uPlot
    // uPlot format: [ [x0, x1, ...], [y0_0, y0_1, ...], [y1_0, y1_1, ...], ... ]
    const plotData = [];

    // Sumbu X: bisa frame index atau millis
    if (xAxisMode === "millis") {
        // Gunakan data millis (kolom pertama dari allData)
        plotData.push(allData[0].slice(startIdx, endIdx));
    } else {
        // Gunakan frame index (0, 1, 2, ...)
        const xArr = [];
        for (let i = startIdx; i < endIdx; i++) {
            xArr.push(i);
        }
        plotData.push(xArr);
    }

    // Sumbu Y: data variabel (kolom ke-1 sampai N)
    for (let i = 1; i < allData.length; i++) {
        plotData.push(allData[i].slice(startIdx, endIdx));
    }

    // Update uPlot dengan data baru
    plot.setData(plotData);
}


// =============================================================================
// Data Table — 20 Frame Terakhir
// =============================================================================

/**
 * Membangun header tabel berdasarkan HEADER yang diterima.
 */
function buildTableHeader() {
    const tr = document.createElement("tr");
    for (const name of allVariableNames) {
        const th = document.createElement("th");
        th.textContent = name;
        tr.appendChild(th);
    }
    elTableHead.innerHTML = "";
    elTableHead.appendChild(tr);
}


/**
 * Memperbarui isi tabel data (20 frame terakhir).
 * Data terbaru ditampilkan di atas (urutan descending).
 */
function updateTable() {
    if (frameCount === 0) return;

    const totalPoints = allData[0].length;
    const startIdx = Math.max(0, totalPoints - TABLE_MAX_ROWS);

    // Bangun baris-baris tabel
    let html = "";
    // Loop dari data terbaru ke terlama (descending)
    for (let i = totalPoints - 1; i >= startIdx; i--) {
        html += "<tr>";
        for (let j = 0; j < allData.length; j++) {
            const val = allData[j][i];
            // Format angka: integer jika bulat, 4 desimal jika float
            const formatted = Number.isInteger(val) ? val.toString() :
                              val.toFixed(4);
            html += `<td>${formatted}</td>`;
        }
        html += "</tr>";
    }

    elTableBody.innerHTML = html;
}


// =============================================================================
// Settings UI — Visibility Checkboxes
// =============================================================================

/**
 * Membuat checkbox untuk setiap variabel (toggle visibility di grafik).
 */
function buildVisibilityCheckboxes() {
    elVisCheckboxes.innerHTML = "";

    for (let i = 0; i < variableNames.length; i++) {
        const color = SERIES_COLORS[i % SERIES_COLORS.length];
        const label = document.createElement("label");
        label.className = "checkbox-label";

        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = true;
        checkbox.dataset.index = i;

        // Event: toggle visibility saat checkbox berubah
        checkbox.addEventListener("change", (e) => {
            const idx = parseInt(e.target.dataset.index);
            seriesVisibility[idx] = e.target.checked;

            // Update visibility di uPlot (seri index = idx + 1, karena index 0 = sumbu X)
            if (plot) {
                plot.setSeries(idx + 1, { show: e.target.checked });
            }
        });

        // Color swatch (kotak warna kecil)
        const swatch = document.createElement("span");
        swatch.className = "var-color-swatch";
        swatch.style.backgroundColor = color;

        // Nama variabel
        const nameSpan = document.createElement("span");
        nameSpan.textContent = variableNames[i];

        label.appendChild(checkbox);
        label.appendChild(swatch);
        label.appendChild(nameSpan);
        elVisCheckboxes.appendChild(label);
    }
}


// =============================================================================
// Event Handlers — Tombol dan Kontrol
// =============================================================================

// --- PAUSE / RESUME ---
elBtnPause.addEventListener("click", () => {
    isPaused = !isPaused;
    if (isPaused) {
        elBtnPause.querySelector(".btn-label").textContent = "Resume";
        elBtnPause.querySelector(".btn-icon").textContent = "▶";
        elBtnPause.classList.add("paused");
    } else {
        elBtnPause.querySelector(".btn-label").textContent = "Pause";
        elBtnPause.querySelector(".btn-icon").textContent = "⏸";
        elBtnPause.classList.remove("paused");
    }
});

// --- ZOOM IN (kurangi visible points → lihat lebih detail) ---
elBtnZoomIn.addEventListener("click", () => {
    visiblePoints = Math.max(50, Math.floor(visiblePoints * 0.7));
    elVisibleSlider.value = visiblePoints;
    elVisibleValue.textContent = visiblePoints;
});

// --- ZOOM OUT (tambah visible points → lihat lebih banyak data) ---
elBtnZoomOut.addEventListener("click", () => {
    visiblePoints = Math.min(2000, Math.floor(visiblePoints * 1.4));
    elVisibleSlider.value = visiblePoints;
    elVisibleValue.textContent = visiblePoints;
});

// --- RECORDING ---
elBtnRecord.addEventListener("click", () => {
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        console.warn("[REC] WebSocket tidak terhubung!");
        return;
    }
    if (isRecording) {
        ws.send("REC:stop");
    } else {
        ws.send("REC:start");
    }
});

/**
 * Update tampilan tombol rekaman berdasarkan status.
 */
function updateRecordButton() {
    const label = elBtnRecord.querySelector(".btn-label");
    const icon = elBtnRecord.querySelector(".btn-icon");
    if (isRecording) {
        label.textContent = "Stop Recording";
        icon.textContent = "⏹";
        elBtnRecord.classList.add("recording");
    } else {
        label.textContent = "Start Recording";
        icon.textContent = "⏺";
        elBtnRecord.classList.remove("recording");
    }
}

// --- SEND COMMAND ke ESP32 ---
function sendCommand() {
    const cmd = elCmdInput.value.trim();
    if (!cmd) return;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
        console.warn("[CMD] WebSocket tidak terhubung!");
        return;
    }
    ws.send(`CMD:${cmd}`);
    console.log(`[CMD] Dikirim: ${cmd}`);
    elCmdInput.value = "";
}

elBtnSendCmd.addEventListener("click", sendCommand);
elCmdInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") sendCommand();
});

// --- Y-AXIS SCALING ---
// Toggle tampilan input manual saat radio berubah
document.querySelectorAll('input[name="y-scale"]').forEach((radio) => {
    radio.addEventListener("change", (e) => {
        yScaleMode = e.target.value;
        if (yScaleMode === "manual") {
            elManualScaleInputs.classList.remove("hidden");
        } else {
            elManualScaleInputs.classList.add("hidden");
            // Kembali ke auto: re-init plot
            initPlot();
        }
    });
});

// Tombol Apply untuk skala manual
elBtnApplyScale.addEventListener("click", () => {
    yManualMin = parseFloat(elYMin.value) || -100;
    yManualMax = parseFloat(elYMax.value) || 100;
    // Re-init plot dengan range baru
    initPlot();
});

// --- X-AXIS MODE ---
document.querySelectorAll('input[name="x-mode"]').forEach((radio) => {
    radio.addEventListener("change", (e) => {
        xAxisMode = e.target.value;
        // Re-init plot karena data sumbu X berubah format
        initPlot();
    });
});

// --- VISIBLE POINTS SLIDER ---
elVisibleSlider.addEventListener("input", (e) => {
    visiblePoints = parseInt(e.target.value);
    elVisibleValue.textContent = visiblePoints;
});


// =============================================================================
// Render Loop — Update UI setiap 250ms
// =============================================================================

/**
 * Main render loop.
 * Dipanggil setiap RENDER_INTERVAL ms.
 * Mengupdate grafik, tabel, dan statistik.
 */
function renderLoop() {
    // Update statistik (FPS counter)
    const now = Date.now();
    if (now - lastFpsUpdate >= 1000) {
        elFpsValue.textContent = framesInLastSecond;
        framesInLastSecond = 0;
        lastFpsUpdate = now;
    }

    // Update total points counter
    elTotalValue.textContent = frameCount.toLocaleString();

    // Jika di-pause, skip update grafik dan tabel
    // (tapi data tetap masuk ke buffer)
    if (isPaused) return;

    // Update grafik uPlot
    updatePlot();

    // Update tabel data
    updateTable();
}


// =============================================================================
// Window Resize — Auto-resize grafik uPlot
// =============================================================================

/**
 * Resize uPlot saat ukuran window berubah.
 */
function handleResize() {
    if (!plot) return;
    const rect = elUplotWrapper.getBoundingClientRect();
    const w = Math.max(rect.width - 10, 300);
    const h = Math.max(rect.height - 10, 300);
    plot.setSize({ width: w, height: h });
}

// Debounce resize agar tidak terlalu sering dipanggil
let resizeTimeout;
window.addEventListener("resize", () => {
    clearTimeout(resizeTimeout);
    resizeTimeout = setTimeout(handleResize, 200);
});


// =============================================================================
// Inisialisasi Aplikasi
// =============================================================================

/**
 * Entry point aplikasi.
 * Dipanggil saat halaman selesai dimuat.
 */
function init() {
    console.log("═══════════════════════════════════════════");
    console.log("  ESP32 Telemetry Dashboard — Initialized  ");
    console.log("═══════════════════════════════════════════");

    // Mulai koneksi WebSocket
    connectWebSocket();

    // Mulai render loop (setiap 250ms)
    renderTimerId = setInterval(renderLoop, RENDER_INTERVAL);
}

// Jalankan setelah DOM siap
document.addEventListener("DOMContentLoaded", init);
