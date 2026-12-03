<?php
function cfg(): array { static $c; return $c ??= require __DIR__ . '/config.php'; }

function out(int $code, array $data) {
  http_response_code($code);
  header('Content-Type: application/json');
  echo json_encode($data);
  exit;
}
function body(): array { return json_decode(file_get_contents('php://input'), true) ?? []; }

// Minimal Supabase REST (PostgREST) client. Returns decoded rows, or null on error.
function sb(string $method, string $path, ?array $body = null, array $extra = []): ?array {
  $c = cfg();
  if ($c['supabase_secret_key'] === '') {
    error_log('SUPABASE_SECRET_KEY is not configured');
    return null;
  }
  $ch = curl_init(rtrim($c['supabase_url'], '/') . '/rest/v1/' . $path);
  $h = ['apikey: ' . $c['supabase_secret_key'], 'Content-Type: application/json'];
  curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15,
    CURLOPT_HTTPHEADER => array_merge($h, $extra)]);
  if ($body !== null) curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
  $res = curl_exec($ch);
  $code = curl_getinfo($ch, CURLINFO_HTTP_CODE);
  curl_close($ch);
  if ($res === false || $code >= 400) { error_log("Supabase $method $path -> $code $res"); return null; }
  return $res === '' ? [] : (json_decode($res, true) ?? []);
}

// Identify the box from the X-Device-Key header.
function require_device(): array {
  $key = $_SERVER['HTTP_X_DEVICE_KEY'] ?? '';
  if ($key === '') out(401, ['error' => 'missing device key']);
  $r = sb('GET', 'devices?device_key=eq.' . rawurlencode($key) . '&select=id,patient_id,patients(id,full_name,provider_id,timezone)');
  if (!$r) out(401, ['error' => 'unknown device']);
  return $r[0];
}

function tz_offset(string $tz): int {
  return (new DateTimeZone($tz))->getOffset(new DateTime('now', new DateTimeZone('UTC')));
}

function send_sms(string $to, string $text): void {
  $c = cfg();
  if (empty($c['at_api_key'])) return;
  $ch = curl_init('https://api.africastalking.com/version1/messaging');
  curl_setopt_array($ch, [CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15,
    CURLOPT_HTTPHEADER => ['apiKey: ' . $c['at_api_key'], 'Accept: application/json'],
    CURLOPT_POSTFIELDS => http_build_query(['username' => $c['at_username'], 'to' => $to, 'message' => $text])]);
  curl_exec($ch);
  curl_close($ch);
}

// Save an in-app notification (dashboard shows it live) and send SMS / email to the provider.
function notify(array $patient, string $level, string $message): void {
  sb('POST', 'notifications', [['provider_id' => $patient['provider_id'], 'patient_id' => $patient['id'], 'level' => $level, 'message' => $message]]);
  $p = sb('GET', 'providers?id=eq.' . $patient['provider_id'] . '&select=email,phone');
  if (!$p) return;
  $p = $p[0];
  if (!empty($p['phone'])) send_sms($p['phone'], 'SM BOX: ' . $message);
  if (!empty($p['email']) && cfg()['send_email']) @mail($p['email'], 'SM BOX: ' . ($level === 'alert' ? 'Alert' : 'Update'), $message);
}

// Store one dose result and notify the provider (skips duplicates if the box retries).
function record_result(array $patient, array $sched, int $dueTs, string $status, array $extra = []): void {
  $due = gmdate('c', $dueTs);
  $ex = sb('GET', "intake_logs?schedule_id=eq.{$sched['id']}&due_at=eq." . rawurlencode($due) . '&select=id,status');
  if ($ex && $ex[0]['status'] === $status) return;
  $row = array_merge([
    'schedule_id' => $sched['id'], 'medicine_id' => $sched['medicines']['id'], 'patient_id' => $patient['id'],
    'due_at' => $due, 'status' => $status, 'expected_units' => $sched['dose_units'],
  ], $extra);
  sb('POST', 'intake_logs?on_conflict=schedule_id,due_at', [$row], ['Prefer: resolution=merge-duplicates']);

  $local = (new DateTime('@' . $dueTs))->setTimezone(new DateTimeZone($patient['timezone']))->format('H:i');
  $m = $sched['medicines']['name']; $n = $patient['full_name']; $d = $sched['dose_units'];
  $msg = match ($status) {
    'taken'   => "$n took $m ($d) on time. Due $local.",
    'partial' => "$n took only part of $m. Due $local, expected $d.",
    'extra'   => "$n took more $m than prescribed. Due $local, expected $d.",
    default   => "$n missed $m ($d). Due $local.",
  };
  notify($patient, $status === 'taken' ? 'info' : 'alert', $msg);
}
