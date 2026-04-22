import asyncio
import websockets
import http.server
import socketserver
import threading
import time
import os

# --- Configuration ---
WS_HOST = "0.0.0.0"
WS_PORT = 8765
HTTP_PORT = 8000
DASHBOARD_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "dashboard")

# --- State ---
esp_client = None
ui_clients = set()
data_buffer = []  # Buffer for incoming telemetry lines
current_header = ""

# Recording state
is_recording = False
record_file = None

# --- HTTP Server (for serving the dashboard) ---
def start_http_server():
    os.chdir(DASHBOARD_DIR)
    Handler = http.server.SimpleHTTPRequestHandler
    with socketserver.TCPServer(("", HTTP_PORT), Handler) as httpd:
        print(f"HTTP Server running at http://localhost:{HTTP_PORT} (serving {DASHBOARD_DIR})")
        httpd.serve_forever()

# --- WebSocket Handlers ---
async def handle_esp(websocket):
    global esp_client, current_header, is_recording, record_file
    print("ESP32 Connected!")
    esp_client = websocket
    try:
        async for message in websocket:
            if message.startswith("HEADER:"):
                current_header = message[7:] # Strip "HEADER:"
                print(f"Received Header: {current_header}")
                # Broadcast header to all UI clients immediately
                if ui_clients:
                    websockets.broadcast(ui_clients, f"HEADER:{current_header}")
                
                # If we are recording and get a new header, write it to the file
                if is_recording and record_file:
                    record_file.write(current_header + "\n")
                    record_file.flush()
            else:
                # Add data frame to buffer
                data_buffer.append(message)
                
                # Write to CSV if recording
                if is_recording and record_file:
                    record_file.write(message + "\n")
                    # Do not flush every line to save disk I/O, flush periodically or on stop
    except websockets.exceptions.ConnectionClosed:
        print("ESP32 Disconnected!")
    finally:
        esp_client = None

async def handle_ui(websocket):
    global ui_clients, is_recording, record_file
    print("UI Client Connected!")
    ui_clients.add(websocket)
    
    # Send current header if available so UI can initialize
    if current_header:
        await websocket.send(f"HEADER:{current_header}")
        
    try:
        async for message in websocket:
            # Handle commands from UI
            if message.startswith("CMD:"):
                cmd = message[4:]
                print(f"UI Command to ESP: {cmd}")
                if esp_client:
                    await esp_client.send(cmd)
            elif message == "REC:start":
                if not is_recording:
                    filename = f"telemetry_{int(time.time())}.csv"
                    record_file = open(filename, "w")
                    if current_header:
                        record_file.write(current_header + "\n")
                    is_recording = True
                    print(f"Started recording to {filename}")
            elif message == "REC:stop":
                if is_recording:
                    is_recording = False
                    if record_file:
                        record_file.close()
                        record_file = None
                    print("Stopped recording.")
    except websockets.exceptions.ConnectionClosed:
        print("UI Client Disconnected!")
    finally:
        ui_clients.remove(websocket)

async def ws_router(websocket):
    path = websocket.request.path
    if path == "/esp":
        await handle_esp(websocket)
    elif path == "/ui":
        await handle_ui(websocket)
    else:
        print(f"Unknown path: {path}")

async def batch_sender():
    """Background task to send batched data to UI clients every 250ms."""
    global data_buffer
    while True:
        await asyncio.sleep(0.25) # 250 ms interval
        if data_buffer and ui_clients:
            # Join the lines with newline character
            batch_data = "\n".join(data_buffer)
            # Prefix with BATCH: to identify it's data
            payload = f"BATCH:{batch_data}"
            websockets.broadcast(ui_clients, payload)
            data_buffer.clear()
        elif data_buffer and not ui_clients:
            # If no UI clients are connected, just clear the buffer so it doesn't grow infinitely
            data_buffer.clear()

async def main():
    # Start HTTP server in a daemon thread
    http_thread = threading.Thread(target=start_http_server, daemon=True)
    http_thread.start()

    # Start WebSocket server
    print(f"WebSocket Server starting on ws://{WS_HOST}:{WS_PORT}")
    server = await websockets.serve(ws_router, WS_HOST, WS_PORT)
    
    # Start the batch sender task
    sender_task = asyncio.create_task(batch_sender())
    
    await server.wait_closed()

if __name__ == "__main__":
    asyncio.run(main())
