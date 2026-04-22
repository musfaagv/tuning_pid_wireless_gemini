// --- Configuration & State ---
const WS_PORT = 8765;
const wsUrl = `ws://${window.location.hostname}:${WS_PORT}/ui`;
let ws;

let isPaused = false;
let isRecording = false;

// Data buffers for uPlot
// uPlot expects data as [ [x1, x2, ...], [y11, y12, ...], [y21, y22, ...] ]
let plotData = []; 
let headerNames = []; // Includes "millis" at index 0
let frameCount = 0;

let uplotInst = null;

// Settings
let windowSize = 500;
let xAxisMode = 'time'; // 'time' or 'frames'
let yScaleMode = 'auto'; // 'auto' or 'manual'
let yMin = -2;
let yMax = 2;

// Colors for series
const seriesColors = [
    "#f8fafc", // Time axis (not used for drawing line)
    "#3b82f6", // Blue
    "#10b981", // Green
    "#f59e0b", // Yellow
    "#ef4444", // Red
    "#8b5cf6", // Purple
    "#ec4899", // Pink
    "#14b8a6", // Teal
    "#f97316", // Orange
];

// --- DOM Elements ---
const elStatusDot = document.getElementById('ws-status-dot');
const elStatusText = document.getElementById('ws-status-text');
const elBtnPause = document.getElementById('btn-pause');
const elBtnRecord = document.getElementById('btn-record');
const elPlotContainer = document.getElementById('plot-container');
const elVarToggles = document.getElementById('variable-toggles');
const elXAxisMode = document.getElementById('x-axis-mode');
const elWindowSize = document.getElementById('window-size');
const elYScaleRadios = document.getElementsByName('yscale');
const elManualScaleInputs = document.getElementById('manual-scale-inputs');
const elYMin = document.getElementById('y-min');
const elYMax = document.getElementById('y-max');
const elBtnApplyScale = document.getElementById('btn-apply-scale');
const elTableHeaderRow = document.getElementById('table-header-row');
const elTableBody = document.getElementById('table-body');
const elBtnZoomIn = document.getElementById('btn-zoom-in');
const elBtnZoomOut = document.getElementById('btn-zoom-out');

// --- Initialization ---
function initWebSocket() {
    ws = new WebSocket(wsUrl);

    ws.onopen = () => {
        elStatusDot.className = 'dot connected';
        elStatusText.textContent = 'Connected to Server';
    };

    ws.onclose = () => {
        elStatusDot.className = 'dot disconnected';
        elStatusText.textContent = 'Disconnected';
        setTimeout(initWebSocket, 2000); // Auto reconnect
    };

    ws.onmessage = (event) => {
        const msg = event.data;
        if (msg.startsWith('HEADER:')) {
            handleHeader(msg.substring(7));
        } else if (msg.startsWith('BATCH:')) {
            handleBatch(msg.substring(6));
        }
    };
}

// --- Data Handling ---
function handleHeader(headerStr) {
    headerNames = headerStr.split(',').map(s => s.trim());
    
    // Initialize buffers
    plotData = [];
    for (let i = 0; i < headerNames.length; i++) {
        plotData.push([]);
    }
    frameCount = 0;

    buildVariableToggles();
    buildTableHeader();
    initPlot();
}

function handleBatch(batchStr) {
    if (headerNames.length === 0) return; // No header yet

    const lines = batchStr.split('\n');
    let newDataReceived = false;

    // Buffer last 20 frames for the table
    let tableRowsHtml = '';
    const startIdx = Math.max(0, lines.length - 20);

    for (let i = 0; i < lines.length; i++) {
        const line = lines[i].trim();
        if (!line) continue;
        
        const vals = line.split(',').map(Number);
        if (vals.length !== headerNames.length) continue;

        newDataReceived = true;
        
        // Populate uPlot data
        // xAxisMode == 'time' -> use vals[0] (millis)
        // xAxisMode == 'frames' -> use frameCount
        plotData[0].push(xAxisMode === 'time' ? vals[0] : frameCount);

        for (let j = 1; j < vals.length; j++) {
            plotData[j].push(vals[j]);
        }
        frameCount++;

        // Build table row (only for last 20)
        if (i >= startIdx) {
            tableRowsHtml = '<tr>' + vals.map(v => `<td>${v.toFixed(2)}</td>`).join('') + '</tr>' + tableRowsHtml;
        }
    }

    if (newDataReceived) {
        // Enforce window size
        if (plotData[0].length > windowSize) {
            const excess = plotData[0].length - windowSize;
            for (let j = 0; j < plotData.length; j++) {
                plotData[j].splice(0, excess);
            }
        }

        if (!isPaused && uplotInst) {
            uplotInst.setData(plotData);
        }

        // Update table
        elTableBody.innerHTML = tableRowsHtml;
    }
}

// --- uPlot Setup ---
function initPlot() {
    if (uplotInst) {
        uplotInst.destroy();
        elPlotContainer.innerHTML = '';
    }

    const series = [
        // X-axis
        {
            label: xAxisMode === 'time' ? 'Time (ms)' : 'Frame',
            value: (u, v) => v == null ? "-" : v.toFixed(0)
        }
    ];

    for (let i = 1; i < headerNames.length; i++) {
        series.push({
            label: headerNames[i],
            stroke: seriesColors[i % seriesColors.length],
            width: 2,
            show: true, // Managed by toggles
            points: { show: true, size: 4 }
        });
    }

    const opts = {
        width: elPlotContainer.clientWidth,
        height: 400,
        series: series,
        axes: [
            {
                grid: { stroke: "#334155", width: 1 },
                stroke: "#94a3b8"
            },
            {
                grid: { stroke: "#334155", width: 1 },
                stroke: "#94a3b8"
            }
        ],
        scales: {
            x: {
                time: false, // We are passing raw numbers (millis or frames), not unix timestamps
            },
            y: {
                auto: yScaleMode === 'auto',
                range: yScaleMode === 'auto' ? undefined : [yMin, yMax]
            }
        },
        cursor: {
            drag: {
                x: true,
                y: true,
                uni: 50
            }
        }
    };

    uplotInst = new uPlot(opts, plotData, elPlotContainer);
}

// --- UI Builders ---
function buildVariableToggles() {
    elVarToggles.innerHTML = '';
    // Skip index 0 (millis)
    for (let i = 1; i < headerNames.length; i++) {
        const lbl = document.createElement('label');
        const color = seriesColors[i % seriesColors.length];
        lbl.innerHTML = `
            <input type="checkbox" checked data-series-idx="${i}">
            <span style="color: ${color}; font-weight: bold;">■</span> ${headerNames[i]}
        `;
        elVarToggles.appendChild(lbl);
    }

    // Add event listeners
    const checkboxes = elVarToggles.querySelectorAll('input[type="checkbox"]');
    checkboxes.forEach(cb => {
        cb.addEventListener('change', (e) => {
            if (uplotInst) {
                const idx = parseInt(e.target.dataset.seriesIdx);
                uplotInst.setSeries(idx, { show: e.target.checked });
            }
        });
    });
}

function buildTableHeader() {
    elTableHeaderRow.innerHTML = headerNames.map(h => `<th>${h}</th>`).join('');
}

// --- Event Listeners ---
elBtnPause.addEventListener('click', () => {
    isPaused = !isPaused;
    elBtnPause.textContent = isPaused ? 'Resume Rendering' : 'Pause Rendering';
    elBtnPause.className = isPaused ? 'btn success' : 'btn primary';
    // When resuming, immediately render
    if (!isPaused && uplotInst && plotData[0].length > 0) {
        uplotInst.setData(plotData);
    }
});

elBtnRecord.addEventListener('click', () => {
    if (!isRecording) {
        if(ws && ws.readyState === WebSocket.OPEN) {
            ws.send("REC:start");
            isRecording = true;
            elBtnRecord.textContent = 'Stop Recording';
            elBtnRecord.className = 'btn warning';
        }
    } else {
        if(ws && ws.readyState === WebSocket.OPEN) {
            ws.send("REC:stop");
            isRecording = false;
            elBtnRecord.textContent = 'Start Recording';
            elBtnRecord.className = 'btn danger';
        }
    }
});

elXAxisMode.addEventListener('change', (e) => {
    xAxisMode = e.target.value;
    if (headerNames.length > 0) {
        // Re-init plot to apply axis mode changes properly
        initPlot();
    }
});

elWindowSize.addEventListener('change', (e) => {
    windowSize = parseInt(e.target.value) || 500;
});

elYScaleRadios.forEach(radio => {
    radio.addEventListener('change', (e) => {
        yScaleMode = e.target.value;
        if (yScaleMode === 'manual') {
            elManualScaleInputs.classList.remove('hidden');
        } else {
            elManualScaleInputs.classList.add('hidden');
            if (headerNames.length > 0) {
                initPlot();
            }
        }
    });
});

elBtnApplyScale.addEventListener('click', () => {
    yMin = parseFloat(elYMin.value);
    yMax = parseFloat(elYMax.value);
    if (yScaleMode === 'manual' && headerNames.length > 0) {
        initPlot();
    }
});

// Zoom logic
elBtnZoomIn.addEventListener('click', () => {
    if(!uplotInst) return;
    const xMin = uplotInst.scales.x.min;
    const xMax = uplotInst.scales.x.max;
    const range = xMax - xMin;
    uplotInst.setScale('x', { min: xMin + range*0.1, max: xMax - range*0.1 });
});

elBtnZoomOut.addEventListener('click', () => {
    if(!uplotInst) return;
    const xMin = uplotInst.scales.x.min;
    const xMax = uplotInst.scales.x.max;
    const range = xMax - xMin;
    uplotInst.setScale('x', { min: xMin - range*0.1, max: xMax + range*0.1 });
});

// Handle Window Resize
window.addEventListener('resize', () => {
    if (uplotInst) {
        uplotInst.setSize({
            width: elPlotContainer.clientWidth,
            height: 400
        });
    }
});

// Start
initWebSocket();
