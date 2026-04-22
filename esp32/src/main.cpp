#include <Arduino.h>
#include <WiFi.h>
#include <WebSocketsClient.h>

// --- WiFi Credentials ---
const char* ssid = "YOUR_WIFI_SSID";
const char* password = "YOUR_WIFI_PASSWORD";

// --- WebSocket Server Settings ---
const char* websockets_server_host = "192.168.1.100"; // GANTI DENGAN IP LAPTOP ANDA
const uint16_t websockets_server_port = 8765;
const char* websockets_server_path = "/esp"; // Endpoint khusus untuk ESP32

WebSocketsClient webSocket;

// Variabel untuk waktu pengiriman data (100 Hz = 10ms)
unsigned long previousMillis = 0;
const long interval = 10; 

// Status koneksi WebSocket
bool isConnected = false;

// Fungsi untuk menangani event dari WebSocket server
void webSocketEvent(WStype_t type, uint8_t * payload, size_t length) {
  switch(type) {
    case WStype_DISCONNECTED:
      Serial.printf("[WSc] Disconnected!\n");
      isConnected = false;
      break;
    case WStype_CONNECTED:
      Serial.printf("[WSc] Connected to url: %s\n", payload);
      isConnected = true;
      // Kirim HEADER segera setelah terkoneksi
      webSocket.sendTXT("HEADER:millis,sin_wave,cos_wave,random_val");
      break;
    case WStype_TEXT:
      Serial.printf("[WSc] get text: %s\n", payload);
      // Anda dapat menangani perintah yang diterima dari dashboard di sini
      // Misalnya: payload = "CMD:turn_on_led"
      break;
    case WStype_BIN:
    case WStype_ERROR:      
    case WStype_FRAGMENT_TEXT_START:
    case WStype_FRAGMENT_BIN_START:
    case WStype_FRAGMENT:
    case WStype_FRAGMENT_FIN:
      break;
  }
}

void setup() {
  Serial.begin(115200);

  // 1. Connect ke WiFi
  Serial.println();
  Serial.println();
  Serial.print("Connecting to ");
  Serial.println(ssid);

  WiFi.begin(ssid, password);

  while (WiFi.status() != WL_CONNECTED) {
    delay(500);
    Serial.print(".");
  }

  Serial.println("");
  Serial.println("WiFi connected");
  Serial.println("IP address: ");
  Serial.println(WiFi.localIP());

  // 2. Setup WebSocket Client
  // Format: host, port, path
  webSocket.begin(websockets_server_host, websockets_server_port, websockets_server_path);

  // Event handler
  webSocket.onEvent(webSocketEvent);

  // Reconnect otomatis setiap 5 detik jika terputus
  webSocket.setReconnectInterval(5000);
}

void loop() {
  // Loop untuk handle background task WebSocket
  webSocket.loop();

  // 3. Kirim data pada interval tertentu (100Hz) jika terkoneksi
  if (isConnected) {
    unsigned long currentMillis = millis();
    if (currentMillis - previousMillis >= interval) {
      previousMillis = currentMillis;

      // Hasilkan data dummy
      float t = currentMillis / 1000.0; // waktu dalam detik
      float sin_wave = sin(t * 2.0 * PI * 1.0); // 1 Hz sine wave
      float cos_wave = cos(t * 2.0 * PI * 0.5); // 0.5 Hz cosine wave
      int random_val = random(0, 100);

      // Format data: millisValue,value1,value2,value3
      String dataString = String(currentMillis) + "," + 
                          String(sin_wave, 4) + "," + 
                          String(cos_wave, 4) + "," + 
                          String(random_val);
      
      // Kirim ke server
      webSocket.sendTXT(dataString);
    }
  }
}
