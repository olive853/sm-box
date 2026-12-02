<?php
// POST /api/device/heartbeat.php  {rssi, weights:{"1":grams,...}} -> updates stock and low-stock alerts
require __DIR__ . '/../lib.php';
$dev = require_device();
$p = $dev['patients'];
$b = body();
sb('PATCH', 'devices?id=eq.' . $dev['id'], ['last_seen_at' => gmdate('c'), 'rssi' => $b['rssi'] ?? null]);

foreach (($b['weights'] ?? []) as $comp => $grams) {
  $m = sb('GET', 'medicines?patient_id=eq.' . $p['id'] . '&compartment=eq.' . (int)$comp .
    '&select=id,name,unit_weight_g,low_stock_threshold,low_stock_notified');
  if (!$m) continue;
  $m = $m[0];
  $units = max(0, (int)round($grams / (float)$m['unit_weight_g']));
  $low = $units <= (int)$m['low_stock_threshold'];
  $patch = ['current_units' => $units];
  if ($low && !$m['low_stock_notified']) {
    $patch['low_stock_notified'] = true;
    notify($p, 'alert', "Low stock: {$m['name']} for {$p['full_name']} has about $units left.");
  }
  if (!$low && $m['low_stock_notified']) $patch['low_stock_notified'] = false;
  sb('PATCH', 'medicines?id=eq.' . $m['id'], $patch);
}
out(200, ['ok' => true]);
