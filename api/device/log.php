<?php
// POST /api/device/log.php  -> dose result {schedule_id, due_at, status, measured_units, ...}
//                              or {event:"unscheduled_open", compartment}
require __DIR__ . '/../lib.php';
$dev = require_device();
$p = $dev['patients'];
$b = body();

if (($b['event'] ?? '') === 'unscheduled_open') {
  
  notify($p, 'alert', "{$p['full_name']} opened compartment " . (int)($b['compartment'] ?? 0) . " outside a scheduled dose.");
  out(200, ['ok' => true]);
}

if (($b['event'] ?? '') === 'unscheduled_removal') {
  notify($p, 'alert', "Medicine was removed from compartment " . (int)($b['compartment'] ?? 0) . " of {$p['full_name']}'s box outside a scheduled dose.");
  out(200, ['ok' => true]);
}

if (($b['event'] ?? '') === 'manual_override') {
  notify($p, 'alert', "{$p['full_name']}'s box was unlocked with the manual override.");
  out(200, ['ok' => true]);
}

$status = $b['status'] ?? '';
if (!in_array($status, ['taken', 'partial', 'extra', 'missed'], true) || empty($b['schedule_id']) || empty($b['due_at'])) {
  out(400, ['error' => 'bad request']);
}
$s = sb('GET', 'schedules?id=eq.' . rawurlencode($b['schedule_id']) . '&select=id,dose_units,medicines(id,name,patient_id)');
if (!$s || $s[0]['medicines']['patient_id'] !== $p['id']) out(404, ['error' => 'schedule not found']);

record_result($p, $s[0], (int)$b['due_at'], $status, [
  'measured_units'  => $b['measured_units'] ?? null,
  'weight_before_g' => $b['weight_before_g'] ?? null,
  'weight_after_g'  => $b['weight_after_g'] ?? null,
  'taken_at'        => !empty($b['taken_at']) ? gmdate('c', (int)$b['taken_at']) : null,
]);
out(200, ['ok' => true]);