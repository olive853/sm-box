<?php
// Safety net for when a box is offline: marks doses as missed once the grace time has passed.
// Run every 5 minutes:   */5 * * * * php /path/to/api/cron/check_missed.php
require __DIR__ . '/../lib.php';
if (PHP_SAPI !== 'cli' && ($_GET['secret'] ?? '') !== cfg()['cron_secret']) out(403, ['error' => 'forbidden']);

$grace = cfg()['grace_minutes'] * 60;
$now = time();
$rows = sb('GET', 'schedules?active=eq.true&select=id,time_of_day,dose_units,days_of_week,created_at,' .
  'medicines(id,name,patients(id,full_name,provider_id,timezone))') ?? [];

foreach ($rows as $s) {
  $p = $s['medicines']['patients'];
  $tz = new DateTimeZone($p['timezone']);
  $local = new DateTime('now', $tz);
  if (!in_array((int)$local->format('N'), $s['days_of_week'])) continue;
  $due = DateTime::createFromFormat('Y-m-d H:i', $local->format('Y-m-d') . ' ' . substr($s['time_of_day'], 0, 5), $tz)->getTimestamp();
  if ($now < $due + $grace || strtotime($s['created_at']) > $due) continue;   // not overdue yet, or schedule is newer
  $ex = sb('GET', "intake_logs?schedule_id=eq.{$s['id']}&due_at=eq." . rawurlencode(gmdate('c', $due)) . '&select=id');
  if ($ex === []) record_result($p, $s, $due, 'missed');
}
echo "done\n";
