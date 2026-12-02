<?php
// GET  /api/device/schedule.php   (header X-Device-Key)  -> medicines + schedules for this box
require __DIR__ . '/../lib.php';
$dev = require_device();
$p = $dev['patients'];
sb('PATCH', 'devices?id=eq.' . $dev['id'], ['last_seen_at' => gmdate('c')]);

$meds = sb('GET', 'medicines?patient_id=eq.' . $p['id'] .
  '&select=compartment,name,unit_weight_g,schedules(id,time_of_day,dose_units,days_of_week,active)&order=compartment') ?? [];

$result = [];
foreach ($meds as $m) {
  $sch = [];
  foreach ($m['schedules'] as $s) {
    if ($s['active']) $sch[] = ['id' => $s['id'], 'time' => substr($s['time_of_day'], 0, 5), 'dose' => (int)$s['dose_units'], 'days' => $s['days_of_week']];
  }
  $result[] = ['compartment' => (int)$m['compartment'], 'name' => $m['name'], 'unit_weight_g' => (float)$m['unit_weight_g'], 'schedules' => $sch];
}
out(200, ['server_time' => time(), 'tz_offset' => tz_offset($p['timezone']), 'medicines' => $result]);
