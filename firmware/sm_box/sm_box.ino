/*
 * SM BOX firmware (ESP32), 4 compartments.
 * Libraries (Library Manager): HX711 (bogde), RTClib (Adafruit), ArduinoJson 7.x,
 *                              LiquidCrystal I2C (Frank de Brabander), ESP32Servo
 * Serial monitor (115200) commands:
 *   tare <n>          empty compartment n, then run this to zero its scale
 *   cal <n> <grams>   put a known weight on compartment n, then run this
 *   weights           print the current weight of every compartment
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <Preferences.h>
#include <Wire.h>
#include <RTClib.h>
#include <HX711.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>

// ---------- settings ----------
const char* WIFI_SSID  = "MERITEEQ";
const char* WIFI_PASS  = "laurent2";
const char* API_BASE = "http://192.168.0.107:8000/device";   // your computer IP (ipconfig) + :8000. No trailing slash
const char* DEVICE_KEY = "9304bdc9e68d425fbfeab1eb100fc69e";

const int NUM_COMP = 4;
const int MAX_SCHED = 4;                 // schedules per medicine
const uint32_t GRACE_S = 30 * 60;        // window to take a dose
const uint32_t SNOOZE_S = 5 * 60;        // button silences the buzzer this long
const float DOSE_TOLERANCE = 0.4;        // units; |taken - expected| within this = correct dose
const bool USE_LID_SENSOR = false;       // false = no lid sensors: doses are detected from the weight change only
const float NOISE_G = 0.15;              // smallest weight change (grams) counted as real; raise it if you get false alarms

// ---------- pins ----------
const int HX_DT[NUM_COMP]  = {32, 33, 25, 26};
const int HX_SCK[NUM_COMP] = {27, 14, 13, 4};
const int REED[NUM_COMP]   = {34, 35, 36, 39};   // needs external 10k pull-up to 3.3V; reed to GND (LOW = lid closed)
const int LED[NUM_COMP]    = {23, 5, 16, 17};
const int BUZZER = 18;
const int BTN = 19;                              // button to GND
const int RED_LED = 2;                           // red LED: lights 1 minute after a missed/partial/extra dose
const int SERVO_PIN = 15;                        // servo lock on compartment 1
const int LOCK_COMP = 0;                         // compartment index the servo locks (0 = compartment 1)
const int LOCKED_ANGLE = 0, UNLOCKED_ANGLE = 90; // adjust to your lock mechanism
const bool LID_SENSOR_NC = false;                // true if your lid sensor is normally-closed (NC)
// RTC DS3231 + 16x2 LCD share the I2C bus: SDA 21, SCL 22

struct Sched  { char id[40]; uint16_t minute; uint8_t dose; uint8_t days; uint32_t lastDue; };
struct Med    { bool used; char name[24]; float unitG; uint8_t n; Sched s[MAX_SCHED]; };
struct Active { bool on; int s; uint32_t due; float before; float last; bool lidOpened; uint32_t snoozeUntil; uint32_t lastBeep; float taken; };

Med meds[NUM_COMP];
Active act[NUM_COMP];
bool prevOpen[NUM_COMP];
float base[NUM_COMP], cand[NUM_COMP];                 // steady weight, and weight being checked for steadiness
uint32_t candSince[NUM_COMP], lastRead[NUM_COMP];
bool baseInit[NUM_COMP], changing[NUM_COMP];
HX711 scale[NUM_COMP];
RTC_DS3231 rtc;
Preferences prefs;
WiFiClientSecure secureClient;
WiFiClient plainClient;
long tzOffset = 0;
uint32_t lastSync = 0, lastBeat = 0, lastRetry = 0, lastWifi = 0;
String retryQueue[8];
int retryCount = 0;

uint32_t utcNow() { return rtc.now().unixtime(); }
bool lidOpen(int i) { if (!USE_LID_SENSOR) return false; bool high = digitalRead(REED[i]) == HIGH; return LID_SENSOR_NC ? !high : high; }
float readGrams(int i) { return scale[i].get_units(8); }
void beep(int ms = 120) { digitalWrite(BUZZER, HIGH); delay(ms); digitalWrite(BUZZER, LOW); }
bool anyActive() { for (int i = 0; i < NUM_COMP; i++) if (act[i].on) return true; return false; }

// ---------- network ----------
bool httpBegin(HTTPClient& http, const String& url) {
  bool ok = url.startsWith("https") ? http.begin(secureClient, url) : http.begin(plainClient, url);
  if (ok) { http.addHeader("X-Device-Key", DEVICE_KEY); http.addHeader("Content-Type", "application/json"); http.setTimeout(10000); }
  return ok;
}

bool postJson(const char* path, const String& body) {
  if (WiFi.status() != WL_CONNECTED) return false;
  HTTPClient http;
  if (!httpBegin(http, String(API_BASE) + path)) return false;
  int code = http.POST(body);
  http.end();
  return code == 200;
}

void flushQueue() {
  if (retryCount == 0 || millis() - lastRetry < 60000) return;
  lastRetry = millis();
  while (retryCount > 0 && postJson("/log.php", retryQueue[0])) {
    for (int k = 1; k < retryCount; k++) retryQueue[k - 1] = retryQueue[k];
    retryCount--;
  }
}


// ---------- LCD, servo lock, red LED, button ----------
LiquidCrystal_I2C lcd(0x27, 16, 2);      // try 0x3F if the screen stays blank
Servo lockServo;
String lcdLine[2];
String resultText = "";
uint32_t resultUntil = 0, redUntil = 0, overrideUntil = 0, lastLcd = 0, lockHoldUntil = 0;
bool isLocked = false, lockInit = false;

String pad16(String s) { while (s.length() < 16) s += ' '; return s.substring(0, 16); }

void lcdShow(const String& a, const String& b) {
  String l0 = pad16(a), l1 = pad16(b);
  if (l0 != lcdLine[0]) { lcd.setCursor(0, 0); lcd.print(l0); lcdLine[0] = l0; }
  if (l1 != lcdLine[1]) { lcd.setCursor(0, 1); lcd.print(l1); lcdLine[1] = l1; }
}

void updateDisplay(uint32_t now) {
  if (millis() - lastLcd < 500) return;
  lastLcd = millis();
  for (int i = 0; i < NUM_COMP; i++) if (act[i].on) {
    lcdShow(String("Take ") + meds[i].name,
            String("Dose: ") + String(meds[i].s[act[i].s].dose) + (act[i].taken > 0.3 ? " (partly)" : ""));
    return;
  }
  if (millis() < resultUntil) { lcdShow("Last dose:", resultText); return; }
  uint32_t local = now + tzOffset;
  char t[17];
  snprintf(t, sizeof(t), "SM BOX  %02u:%02u", (unsigned)((local % 86400) / 3600), (unsigned)((local % 3600) / 60));
  lcdShow(t, WiFi.status() == WL_CONNECTED ? "WiFi: online" : "WiFi: offline");
}

// Unlocked while the compartment is due (or during a caregiver override); locked otherwise.
void updateLock() {
  bool wantLocked = !(act[LOCK_COMP].on || millis() < overrideUntil || millis() < lockHoldUntil);
  if (wantLocked && lidOpen(LOCK_COMP)) return;          // never lock a lid that is open
  if (!lockInit || wantLocked != isLocked) {
    lockServo.write(wantLocked ? LOCKED_ANGLE : UNLOCKED_ANGLE);
    isLocked = wantLocked;
    lockInit = true;
  }
}

// Short press = silence buzzer 5 min. Hold 3 seconds = caregiver override (unlock for 2 min).
void handleButton() {
  static uint32_t downAt = 0;
  static bool wasDown = false;
  bool down = digitalRead(BTN) == LOW;
  if (down && !wasDown) downAt = millis();
  if (down && wasDown && millis() - downAt > 3000 && millis() >= overrideUntil) {
    overrideUntil = millis() + 120000UL;
    beep(300);
    JsonDocument d;
    d["event"] = "manual_override";
    String b;
    serializeJson(d, b);
    postJson("/log.php", b);
  }
  if (!down && wasDown && millis() - downAt > 30 && millis() - downAt < 3000)
    for (int i = 0; i < NUM_COMP; i++) if (act[i].on) act[i].snoozeUntil = millis() + SNOOZE_S * 1000UL;
  wasDown = down;
}

// ---------- schedule ----------
bool parseSchedule(const String& json) {
  JsonDocument doc;
  if (deserializeJson(doc, json)) return false;
  Med old[NUM_COMP];
  memcpy(old, meds, sizeof(meds));
  memset(meds, 0, sizeof(meds));
  tzOffset = doc["tz_offset"] | 0;
  for (JsonObject m : doc["medicines"].as<JsonArray>()) {
    int c = (m["compartment"] | 0) - 1;
    if (c < 0 || c >= NUM_COMP) continue;
    Med& md = meds[c];
    md.used = true;
    strlcpy(md.name, m["name"] | "", sizeof(md.name));
    md.unitG = m["unit_weight_g"] | 1.0f;
    for (JsonObject s : m["schedules"].as<JsonArray>()) {
      if (md.n >= MAX_SCHED) break;
      Sched& sc = md.s[md.n++];
      strlcpy(sc.id, s["id"] | "", sizeof(sc.id));
      int h = 0, mi = 0;
      sscanf(s["time"] | "00:00", "%d:%d", &h, &mi);
      sc.minute = h * 60 + mi;
      sc.dose = s["dose"] | 1;
      sc.days = 0;
      for (JsonVariant d : s["days"].as<JsonArray>()) sc.days |= 1 << (d.as<int>() - 1);
      for (int k = 0; k < old[c].n; k++) if (strcmp(old[c].s[k].id, sc.id) == 0) sc.lastDue = old[c].s[k].lastDue;
    }
  }
  return true;
}

bool syncSchedule() {
  if (WiFi.status() != WL_CONNECTED || anyActive()) return false;
  HTTPClient http;
  if (!httpBegin(http, String(API_BASE) + "/schedule.php")) return false;
  int code = http.GET();
  if (code != 200) { http.end(); return false; }
  String body = http.getString();
  http.end();
  JsonDocument doc;
  if (deserializeJson(doc, body)) return false;
  uint32_t serverTime = doc["server_time"] | 0;
  if (serverTime > 1700000000UL) rtc.adjust(DateTime(serverTime));   // keep the RTC accurate
  if (!parseSchedule(body)) return false;
  prefs.putString("sched", body);                                    // works offline after a restart
  return true;
}

void heartbeat() {
  JsonDocument d;
  d["rssi"] = WiFi.RSSI();
  for (int i = 0; i < NUM_COMP; i++)
    if (meds[i].used && !act[i].on && !lidOpen(i)) d["weights"][String(i + 1)] = readGrams(i);
  String b;
  serializeJson(d, b);
  postJson("/heartbeat.php", b);
}

// ---------- dose logic ----------
void logResult(int i, const char* status, uint32_t now) {
  Active& a = act[i];
  JsonDocument d;
  d["schedule_id"] = meds[i].s[a.s].id;
  d["due_at"] = a.due;
  d["status"] = status;
  d["measured_units"] = a.taken;
  d["weight_before_g"] = a.before;
  d["weight_after_g"] = a.last;
  d["taken_at"] = now;
  String b;
  serializeJson(d, b);
  if (!postJson("/log.php", b) && retryCount < 8) retryQueue[retryCount++] = b;
  digitalWrite(LED[i], LOW);
  a.on = false;
  if (!USE_LID_SENSOR && i == LOCK_COMP) lockHoldUntil = millis() + 8000;   // keep unlocked while the lid is closed by hand
  if (strcmp(status, "taken") != 0) redUntil = millis() + 60000;
  resultText = strcmp(status, "taken") == 0 ? "Taken, thank you" : strcmp(status, "partial") == 0 ? "Only part taken" : strcmp(status, "extra") == 0 ? "Too many taken" : "Dose missed";
  resultUntil = millis() + 8000;
}

void checkDue(uint32_t now) {
  uint32_t local = now + tzOffset;
  int dow = ((local / 86400) + 3) % 7;                        // 0 = Monday
  uint32_t midnightUtc = local - (local % 86400) - tzOffset;
  for (int i = 0; i < NUM_COMP; i++) {
    if (!meds[i].used || act[i].on) continue;
    for (int k = 0; k < meds[i].n; k++) {
      Sched& s = meds[i].s[k];
      if (!(s.days & (1 << dow))) continue;
      uint32_t due = midnightUtc + s.minute * 60UL;
      if (now >= due && now < due + GRACE_S && s.lastDue != due) {
        s.lastDue = due;
        float w = readGrams(i);
        act[i] = {true, k, due, w, w, false, 0, 0, 0};
        base[i] = w; baseInit[i] = true; changing[i] = false;
        digitalWrite(LED[i], HIGH);
        break;
      }
    }
  }
}

// Returns the settled change in units once the weight has been steady for 2.5 s:
// negative = medicine removed, positive = medicine added. Returns 0 if nothing settled.
float settledChange(int i) {
  if (millis() - lastRead[i] < 1000) return 0;
  lastRead[i] = millis();
  if (!scale[i].wait_ready_timeout(200)) return 0;
  float w = scale[i].get_units(3);
  float unit = meds[i].unitG;
  if (!baseInit[i]) { base[i] = w; baseInit[i] = true; return 0; }
  float move = max(0.3f * unit, NOISE_G);
  float steady = max(0.15f * unit, NOISE_G * 0.5f);
  if (fabs(w - base[i]) < move) { changing[i] = false; return 0; }          // no real change
  if (!changing[i] || fabs(w - cand[i]) > steady) { changing[i] = true; cand[i] = w; candSince[i] = millis(); return 0; }   // still moving
  if (millis() - candSince[i] < 2500) return 0;                             // wait until steady
  float units = (w - base[i]) / unit;
  base[i] = w;
  changing[i] = false;
  return units;
}

void serviceByWeight(int i, uint32_t now) {
  Active& a = act[i];
  float ch = settledChange(i);
  if (!a.on) {                                                // medicine removed with nothing due
    if (ch <= -0.7f) {
      beep(80); delay(80); beep(80);
      JsonDocument d;
      d["event"] = "unscheduled_removal";
      d["compartment"] = i + 1;
      String b;
      serializeJson(d, b);
      postJson("/log.php", b);
    }
    return;
  }
  if (now >= a.due + GRACE_S) { logResult(i, a.taken >= 0.3 ? "partial" : "missed", now); return; }
  if (ch != 0) {
    a.taken -= ch;                                            // removed units count as taken
    if (a.taken < 0) a.taken = 0;                             // tablets put back
    a.last = base[i];
    float dose = meds[i].s[a.s].dose;
    if (fabs(a.taken - dose) <= DOSE_TOLERANCE) { logResult(i, "taken", now); return; }
    if (a.taken > dose) { logResult(i, "extra", now); return; }
    // still short of the dose: keep the reminder until the window ends
  }
  if (!changing[i] && millis() > a.snoozeUntil && millis() - a.lastBeep > 5000) { beep(); a.lastBeep = millis(); }
}

void service(int i, uint32_t now) {
  if (!USE_LID_SENSOR) { serviceByWeight(i, now); return; }
  bool open = lidOpen(i);
  bool justOpened = open && !prevOpen[i];
  bool justClosed = !open && prevOpen[i];
  prevOpen[i] = open;
  Active& a = act[i];

  if (!a.on) {                                                // lid opened with nothing due
    if (justOpened) {
      beep(80); delay(80); beep(80);
      JsonDocument d;
      d["event"] = "unscheduled_open";
      d["compartment"] = i + 1;
      String b;
      serializeJson(d, b);
      postJson("/log.php", b);
    }
    return;
  }

  if (now >= a.due + GRACE_S) { logResult(i, a.taken >= 0.3 ? "partial" : "missed", now); return; }
  if (justOpened) a.lidOpened = true;

  if (justClosed && a.lidOpened) {
    delay(1500);                                              // let the scale settle
    float after = readGrams(i);
    float units = (a.last - after) / meds[i].unitG;
    a.last = after;
    a.lidOpened = false;
    if (units < 0.3) return;                                  // opened, nothing removed
    a.taken += units;
    float dose = meds[i].s[a.s].dose;
    if (fabs(a.taken - dose) <= DOSE_TOLERANCE) { logResult(i, "taken", now); return; }
    if (a.taken > dose) { logResult(i, "extra", now); return; }
    // still short of the dose: keep the reminder until the window ends
  }

  if (!a.lidOpened && millis() > a.snoozeUntil && millis() - a.lastBeep > 5000) { beep(); a.lastBeep = millis(); }
}

// ---------- calibration over serial ----------
void handleSerial() {
  if (!Serial.available()) return;
  String l = Serial.readStringUntil('\n');
  l.trim();
  int n; float g;
  if (sscanf(l.c_str(), "tare %d", &n) == 1 && n >= 1 && n <= NUM_COMP) {
    scale[n - 1].tare(15);
    baseInit[n - 1] = false;
    prefs.putLong(("off" + String(n - 1)).c_str(), scale[n - 1].get_offset());
    Serial.println("tared");
  } else if (sscanf(l.c_str(), "cal %d %f", &n, &g) == 2 && n >= 1 && n <= NUM_COMP && g > 0) {
    float factor = scale[n - 1].get_value(15) / g;
    scale[n - 1].set_scale(factor);
    baseInit[n - 1] = false;
    prefs.putFloat(("cal" + String(n - 1)).c_str(), factor);
    Serial.println("calibrated");
  } else if (l == "weights") {
    for (int i = 0; i < NUM_COMP; i++) {
      if (scale[i].wait_ready_timeout(300)) Serial.printf("compartment %d: %.2f g\n", i + 1, readGrams(i));
      else Serial.printf("compartment %d: not connected\n", i + 1);
    }
  }
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);
  lcd.init();
  lcd.backlight();
  lcdShow("SM BOX", "Starting...");
  prefs.begin("smbox", false);
  pinMode(BUZZER, OUTPUT);
  pinMode(BTN, INPUT_PULLUP);
  pinMode(RED_LED, OUTPUT);
  ESP32PWM::allocateTimer(0);
  lockServo.attach(SERVO_PIN);
  for (int i = 0; i < NUM_COMP; i++) {
    pinMode(LED[i], OUTPUT);
    pinMode(REED[i], INPUT);
    scale[i].begin(HX_DT[i], HX_SCK[i]);
    scale[i].set_scale(prefs.getFloat(("cal" + String(i)).c_str(), 1.0f));
    scale[i].set_offset(prefs.getLong(("off" + String(i)).c_str(), 0));
  }
  if (!rtc.begin()) Serial.println("RTC not found");
  secureClient.setInsecure();      // for production, pin your server certificate instead
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  for (int t = 0; t < 40 && WiFi.status() != WL_CONNECTED; t++) delay(500);
  if (WiFi.status() == WL_CONNECTED) Serial.println("WiFi connected, IP " + WiFi.localIP().toString());
  else Serial.printf("WiFi NOT connected (status %d). Check the name, password and that it is 2.4 GHz.\n", WiFi.status());
  String saved = prefs.getString("sched", "");
  if (saved.length()) parseSchedule(saved);
  syncSchedule();
  lastSync = lastBeat = millis();
  Serial.println("SM BOX ready");
}

void loop() {
  handleSerial();
  uint32_t now = utcNow();
  static uint32_t lastTick = 0;
  if (now != lastTick) { lastTick = now; checkDue(now); }
  for (int i = 0; i < NUM_COMP; i++) if (meds[i].used) service(i, now);

  handleButton();
  digitalWrite(RED_LED, millis() < redUntil);
  updateLock();
  updateDisplay(now);

  if (WiFi.status() != WL_CONNECTED && millis() - lastWifi > 30000) { lastWifi = millis(); WiFi.disconnect(); WiFi.begin(WIFI_SSID, WIFI_PASS); }
  if (millis() - lastSync > 15UL * 60 * 1000) { lastSync = millis(); syncSchedule(); }
  if (millis() - lastBeat > 5UL * 60 * 1000)  { lastBeat = millis(); heartbeat(); }
  flushQueue();
  delay(50);
}