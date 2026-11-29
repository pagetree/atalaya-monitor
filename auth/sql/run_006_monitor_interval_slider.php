<?php

declare(strict_types=1);

require dirname(__DIR__) . '/includes/db.php';

$db = auth_db();
$sql = file_get_contents(__DIR__ . '/006_monitor_interval_slider.sql');
if ($sql === false) {
    fwrite(STDERR, "Could not read migration file.\n");
    exit(1);
}

$db->exec($sql);
fwrite(STDOUT, "Migration applied: 006_monitor_interval_slider.sql\n");
