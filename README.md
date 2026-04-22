# Real-time Telemetry System

A real-time telemetry system where an ESP32 sends sensor data over WiFi to a laptop-hosted WebSocket server, which then forwards the data to a web dashboard for visualization.

## Features
- **High-speed Logging:** ESP32 streams data at ~100Hz.
- **Efficient Visualization:** Python server batches data every 250ms for smooth browser rendering.
- **Dynamic Dashboard:** Real-time graph using `uPlot` with zooming, panning, and pause capabilities.
- **CSV Recording:** Start and stop data recording directly from the web dashboard.
- **Data Table:** Displays the latest incoming data points.

## Architecture
1. **ESP32 (Client):** Connects to the local WiFi and WebSocket server to stream data.
2. **Python Server (Host):**
   - WebSocket Server (`ws://<IP>:8765/esp` and `/ui`)
   - HTTP Server (`http://<IP>:8000`) for serving the dashboard UI.
3. **Web Dashboard (Browser):** HTML/JS/CSS frontend that plots data and sends commands.

---

## 1. Prerequisites

- **Python 3.10+**
- **PlatformIO** (or Arduino IDE) for the ESP32.
- An ESP32 development board.
- A local WiFi network (ESP32 and Laptop must be on the same network).

---

## 2. Setting Up the Server

1. Open a terminal and navigate to the `server/` directory:
   ```bash
   cd server
   ```
2. (Optional but recommended) Create a virtual environment:
   ```bash
   python -m venv venv
   source venv/bin/activate  # On Windows: venv\Scripts\activate
   ```
3. Install the dependencies:
   ```bash
   pip install -r requirements.txt
   ```
4. Find your laptop's local IP address on the WiFi network (e.g., `192.168.1.X`).
   - On Linux/macOS: `ip addr` or `ifconfig`
   - On Windows: `ipconfig`
5. Run the server:
   ```bash
   python server.py
   ```
   *The server will start both the WebSocket server on port 8765 and the HTTP server on port 8000.*

---

## 3. Setting Up the ESP32

1. Open the `esp32/` folder in VS Code with the PlatformIO extension installed.
2. Open `src/main.cpp`.
3. Update the following variables with your specific configuration:
   - `const char* ssid = "YOUR_WIFI_SSID";`
   - `const char* password = "YOUR_WIFI_PASSWORD";`
   - `const char* websockets_server_host = "YOUR_LAPTOP_IP";` (The IP you found in Step 2.4).
4. Build and upload the code to your ESP32.
5. Open the Serial Monitor (baud rate 115200) to verify it connects to WiFi and the WebSocket server.

---

## 4. Using the Web Dashboard

1. Open your web browser (Chrome, Firefox, Edge).
2. Navigate to `http://localhost:8000` (or `http://YOUR_LAPTOP_IP:8000` if accessing from another device on the network).
3. The dashboard will automatically connect to the WebSocket server and begin displaying data if the ESP32 is running.
4. **Controls:**
   - **Pause/Resume:** Freezes the graph rendering. Data continues to be buffered in the background.
   - **Start/Stop Recording:** Instructs the server to save incoming ESP32 data to a `.csv` file in the `server/` directory.
   - **Checkboxes:** Toggle visibility of specific variables on the graph.
   - **X/Y Axis Controls:** Manually set scaling limits or toggle auto-scaling.
