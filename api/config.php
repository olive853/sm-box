<?php
// Copy your real values here (or set them as environment variables on the server).
return [
  'supabase_url'         => getenv('SUPABASE_URL') ?: 'https://bfssjhaynjcucvnutbhz.supabase.co',
  'supabase_secret_key'  => getenv('SUPABASE_SECRET_KEY') ?: '', // keep secret, server only
  'grace_minutes'        => 30,      // how long after the due time before a dose counts as missed
  'cron_secret'          => getenv('CRON_SECRET') ?: 'change-me',
  'send_email'           => false,   // true = also email the provider (needs working mail() on the server)
  'at_username'          => getenv('AT_USERNAME') ?: '',   // Africa's Talking SMS (leave empty to disable)
  'at_api_key'           => getenv('AT_API_KEY') ?: '',
];
