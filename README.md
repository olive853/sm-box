# SM BOX software

```
database/schema.sql   Supabase tables, security rules, signup trigger
api/                  PHP API the box talks to (+ cron for missed doses, SMS/email alerts)
firmware/sm_box/      ESP32 firmware (Arduino)
dashboard/            React + Vite provider dashboard
```

## Setup order

1. **Database**: create a Supabase project, open SQL Editor, run `database/schema.sql`.
2. **API** (PHP 8+ with curl): upload `api/` to your server and set `SUPABASE_URL`,
   `SUPABASE_SECRET_KEY`, and `CRON_SECRET` as server environment variables (plus optional
   `AT_USERNAME` and `AT_API_KEY`). Keep the secret key server-side and out of source control.
   Add a cron job: `*/5 * * * * php /path/to/api/cron/check_missed.php`
3. **Dashboard**: `cd dashboard && cp .env.example .env` (Supabase URL + **publishable** key), then
   `npm install && npm run dev`. Create a provider account, add your phone number on the Overview page.
   To deploy on Vercel, import this repository, set the project root to `dashboard`, and add
   `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as environment variables for the deployment.
   The publishable key is intended for browser use; never put the secret key in the dashboard.
4. **First patient**: add a patient (set the time zone), register their box (copy the device key),
   add medicines with the weight of one tablet, then add dose times.
5. **Firmware**: install HX711 (bogde), RTClib, ArduinoJson 7 in Arduino IDE. Edit WiFi, `API_BASE` and
   `DEVICE_KEY` in `sm_box.ino`, upload to the ESP32.
6. **Calibrate** each scale in the Serial Monitor (115200): `tare 1` with the compartment empty,
   then `cal 1 50` with a 50 g known weight on it. Repeat for each compartment.

## How a dose works
Due time: LED lights and the buzzer beeps. The patient opens the lid, takes the dose, closes it.
The box weighs before and after, converts the difference to units, and reports taken, partial,
extra or missed. The API saves it and notifies the provider (dashboard, SMS, optional email).
If the box is offline, `check_missed.php` marks the dose missed after the grace time (30 min).

## Security notes
- Never put the Supabase service key in the dashboard or firmware. Only the PHP server uses it.
- Use HTTPS for the API. The firmware skips certificate checks by default (`setInsecure`); pin your
  certificate before real patients use it.
