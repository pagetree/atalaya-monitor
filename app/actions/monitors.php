<?php

declare(strict_types=1);

require_once dirname(__DIR__, 2) . '/auth/includes/bootstrap.php';

header('Content-Type: application/json; charset=utf-8');

const BOARD_REGIONS = ['frankfurt', 'capetown', 'singapore', 'sydney'];
const BOARD_KINDS = ['website', 'api', 'keyword', 'port'];

$user = auth_user();
if ($user === null) {
    board_out(['ok' => false, 'error' => 'Sign in again.'], 401);
}

try {
    $db = auth_db();
    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        board_out(board_list($db, $user['id']));
    }
    if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
        board_out(['ok' => false, 'error' => 'That request is not supported.'], 405);
    }
    $raw = file_get_contents('php://input');
    $body = json_decode(is_string($raw) ? $raw : '', true);
    if (!is_array($body)) {
        board_out(['ok' => false, 'error' => 'The monitor could not be read.'], 400);
    }
    $action = (string) ($body['action'] ?? '');
    if ($action === 'create') {
        board_create($db, $user['id'], $body);
    } elseif ($action === 'update') {
        board_update($db, $user['id'], $body);
    } elseif ($action === 'pause') {
        board_pause($db, $user['id'], $body);
    } elseif ($action === 'favorite') {
        board_favorite($db, $user['id'], $body);
    } elseif ($action === 'delete') {
        board_delete($db, $user['id'], $body);
    } elseif ($action === 'delete-all') {
        $stmt = $db->prepare('DELETE FROM monitors WHERE user_id = :user_id');
        $stmt->execute(['user_id' => $user['id']]);
        board_out(['ok' => true]);
    } elseif ($action === 'status-public') {
        board_set_status_public($db, $user['id'], $body);
    } elseif ($action === 'activity') {
        board_activity($db, $user['id'], $body);
    } else {
        board_out(['ok' => false, 'error' => 'That request is not supported.'], 400);
    }
} catch (PDOException $error) {
    if ($error->getCode() === '42P01') {
        board_out(['ok' => false, 'error' => 'The monitors table is not in the database yet.'], 500);
    }
    board_out(['ok' => false, 'error' => 'The monitor could not be saved.'], 500);
}

function board_out(array $payload, int $code = 200): never
{
    http_response_code($code);
    echo json_encode($payload, JSON_UNESCAPED_SLASHES);
    exit;
}

function board_has_exclude(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'monitors' AND column_name = 'exclude'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_has_success(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'monitors' AND column_name = 'success_codes'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_has_group_id(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'monitors' AND column_name = 'group_id'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_has_favorite(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'monitors' AND column_name = 'favorite'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_has_groups_table(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'monitor_groups'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_list(PDO $db, string $userId): array
{
    $excludeSql = board_has_exclude($db) ? 'exclude::text AS exclude' : "'{}'::text AS exclude";
    $successSql = board_has_success($db) ? 'success_codes::text AS success_codes' : "'{}'::text AS success_codes";
    $favoriteSql = board_has_favorite($db) ? 'm.favorite' : 'FALSE AS favorite';
    $hasGroups = board_has_group_id($db) && board_has_groups_table($db);
    $groupIdSql = $hasGroups ? 'm.group_id::text AS group_id' : 'NULL::text AS group_id';
    $groupNameSql = $hasGroups ? 'COALESCE(g.name, \'\') AS group_name' : "'' AS group_name";
    $stmt = $db->prepare(
        'SELECT m.id::text AS id, m.name, m.url, m.kind, m.phrase, m.port, m.interval_ms, m.regions::text AS regions, m.notify, m.paused, '
        . '(EXTRACT(EPOCH FROM m.created_at) * 1000)::bigint AS created_at_ms, '
        . $excludeSql
        . ', '
        . $successSql
        . ', '
        . $favoriteSql
        . ', '
        . $groupIdSql
        . ', '
        . $groupNameSql
        . ' FROM monitors m '
        . ($hasGroups ? 'LEFT JOIN monitor_groups g ON g.id = m.group_id ' : '')
        . 'WHERE m.user_id = :user_id ORDER BY m.created_at ASC'
    );
    $stmt->execute(['user_id' => $userId]);
    $rows = $stmt->fetchAll();

    $latest = [];
    $samples = [];
    $counts = [];
    $log = [];

    if ($rows) {
        $latestStmt = $db->prepare(
            'SELECT DISTINCT ON (c.monitor_id, c.region)
                c.monitor_id::text AS monitor_id, c.region, c.state, c.http_code, c.ms, c.note,
                (EXTRACT(EPOCH FROM c.checked_at) * 1000)::bigint AS at_ms
             FROM check_results c
             INNER JOIN monitors m ON m.id = c.monitor_id
             WHERE m.user_id = :user_id
             ORDER BY c.monitor_id, c.region, c.checked_at DESC'
        );
        $latestStmt->execute(['user_id' => $userId]);
        foreach ($latestStmt->fetchAll() as $row) {
            $latest[$row['monitor_id']][] = $row;
        }

        $sampleStmt = $db->prepare(
            'SELECT DISTINCT ON (c.monitor_id, date_trunc(\'hour\', c.checked_at))
                c.monitor_id::text AS monitor_id, c.state, c.ms,
                (EXTRACT(EPOCH FROM date_trunc(\'hour\', c.checked_at)) * 1000)::bigint AS at_ms
             FROM check_results c
             INNER JOIN monitors m ON m.id = c.monitor_id
             WHERE m.user_id = :user_id
               AND c.checked_at > NOW() - INTERVAL \'30 days\'
             ORDER BY c.monitor_id, date_trunc(\'hour\', c.checked_at),
               CASE
                 WHEN c.state = \'down\' THEN 3
                 WHEN c.state = \'answered\' OR (c.state = \'up\' AND c.ms >= 2000) THEN 2
                 WHEN c.state = \'up\' THEN 1
                 ELSE 0
               END DESC'
        );
        $sampleStmt->execute(['user_id' => $userId]);
        foreach ($sampleStmt->fetchAll() as $row) {
            $samples[$row['monitor_id']][] = [
                'at' => (int) $row['at_ms'],
                'state' => $row['state'],
                'ms' => $row['ms'] === null ? null : (int) $row['ms'],
            ];
        }

        $countStmt = $db->prepare(
            'SELECT c.monitor_id::text AS monitor_id,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE c.state = \'down\')::int AS down
             FROM check_results c
             INNER JOIN monitors m ON m.id = c.monitor_id
             WHERE m.user_id = :user_id
               AND c.checked_at > NOW() - INTERVAL \'30 days\'
             GROUP BY c.monitor_id'
        );
        $countStmt->execute(['user_id' => $userId]);
        foreach ($countStmt->fetchAll() as $row) {
            $counts[$row['monitor_id']] = [
                'total' => (int) $row['total'],
                'down' => (int) $row['down'],
            ];
        }

        $logStmt = $db->prepare(
            'SELECT m.name, m.url, c.state, c.http_code, c.ms, c.note, c.region,
                (EXTRACT(EPOCH FROM c.checked_at) * 1000)::bigint AS at_ms
             FROM check_results c
             INNER JOIN monitors m ON m.id = c.monitor_id
             WHERE m.user_id = :user_id
             ORDER BY c.checked_at DESC
             LIMIT 200'
        );
        $logStmt->execute(['user_id' => $userId]);
        foreach ($logStmt->fetchAll() as $row) {
            $log[] = [
                'at' => (int) $row['at_ms'],
                'name' => $row['name'],
                'url' => $row['url'],
                'state' => $row['state'],
                'code' => $row['http_code'] === null ? null : (int) $row['http_code'],
                'ms' => $row['ms'] === null ? null : (int) $row['ms'],
                'note' => (string) $row['note'],
                'region' => (string) $row['region'],
            ];
        }
    }

    $monitors = [];
    $groups = [];
    $groupSeen = [];
    foreach ($rows as $row) {
        $id = (string) $row['id'];
        $groupId = (string) ($row['group_id'] ?? '');
        $groupName = board_clip((string) ($row['group_name'] ?? ''), 60);
        if ($groupId !== '' && $groupName !== '' && !isset($groupSeen[$groupId])) {
            $groupSeen[$groupId] = true;
            $groups[] = ['id' => $groupId, 'name' => $groupName];
        }
        $monitors[] = [
            'id' => $id,
            'name' => $row['name'],
            'url' => $row['url'],
            'kind' => $row['kind'],
            'phrase' => $row['phrase'],
            'exclude' => array_map('intval', board_pg_array($row['exclude'])),
            'success' => array_map('intval', board_pg_array($row['success_codes'])),
            'port' => (int) $row['port'],
            'interval' => (int) $row['interval_ms'],
            'regions' => board_pg_array($row['regions']),
            'notify' => 'email',
            'paused' => board_flag($row['paused']),
            'favorite' => board_flag($row['favorite']),
            'createdAt' => (int) $row['created_at_ms'],
            'last' => board_worst($latest[$id] ?? []),
            'spots' => board_spots($latest[$id] ?? []),
            'samples' => $samples[$id] ?? [],
            'checks' => $counts[$id] ?? null,
            'group' => [
                'id' => $groupId !== '' ? $groupId : null,
                'name' => $groupName,
            ],
        ];
    }

    usort($groups, static fn (array $a, array $b): int => strcmp($a['name'], $b['name']));

    $incidents = board_incidents($db, $userId);

    return [
        'ok' => true,
        'monitors' => $monitors,
        'groups' => $groups,
        'log' => $log,
        'statusPublic' => board_status_public($db, $userId),
        'monitorsLimit' => board_monitors_limit($db, $userId),
        'incidents' => $incidents,
        'pulse' => board_pulse($db, $userId, $incidents),
    ];
}

function board_region_down(array $regions): bool
{
    foreach ($regions as $state) {
        if ($state === 'down') {
            return true;
        }
    }
    return false;
}

function board_incident_cause(array $row): string
{
    $places = [
        'frankfurt' => 'Frankfurt',
        'capetown' => 'Cape Town',
        'singapore' => 'Singapore',
        'sydney' => 'Sydney',
    ];
    $bits = [];
    if (array_key_exists('http_code', $row) && $row['http_code'] !== null && $row['http_code'] !== '') {
        $bits[] = (string) (int) $row['http_code'];
    }
    if (array_key_exists('ms', $row) && $row['ms'] !== null && $row['ms'] !== '') {
        $bits[] = (int) $row['ms'] . ' ms';
    }
    $region = (string) ($row['region'] ?? '');
    if (isset($places[$region])) {
        $bits[] = $places[$region];
    }
    $note = trim((string) ($row['note'] ?? ''));
    if ($note !== '') {
        $bits[] = $note;
    }
    return $bits ? implode(', ', $bits) : 'Service down';
}

function board_incident_row(array $meta, int $started, ?int $resolved, string $cause): array
{
    return [
        'id' => $meta['id'],
        'name' => $meta['name'],
        'url' => $meta['url'],
        'kind' => $meta['kind'],
        'regions' => $meta['regions'],
        'started' => $started,
        'resolved' => $resolved,
        'cause' => $cause,
        'tone' => 'down',
    ];
}

function board_incident_starts(PDO $db, string $userId, array $ids): array
{
    if (!$ids) {
        return [];
    }
    $params = ['user_id' => $userId];
    $marks = [];
    foreach (array_values($ids) as $index => $id) {
        $key = 'id' . $index;
        $marks[] = ':' . $key;
        $params[$key] = $id;
    }
    $stmt = $db->prepare(
        'SELECT monitor_id, region, state, http_code, ms, note, at_ms
         FROM (
            SELECT c.monitor_id::text AS monitor_id, c.region, c.state, c.http_code, c.ms, c.note,
                (EXTRACT(EPOCH FROM c.checked_at) * 1000)::bigint AS at_ms,
                LAG(c.state) OVER (PARTITION BY c.monitor_id, c.region ORDER BY c.checked_at) AS prev_state
            FROM check_results c
            INNER JOIN monitors m ON m.id = c.monitor_id
            WHERE m.user_id = :user_id
              AND c.monitor_id::text IN (' . implode(', ', $marks) . ')
              AND c.checked_at <= NOW() - INTERVAL \'30 days\'
         ) changes
         WHERE prev_state IS NULL OR prev_state IS DISTINCT FROM state
         ORDER BY at_ms ASC'
    );
    $stmt->execute($params);
    $state = [];
    $open = [];
    foreach ($stmt->fetchAll() as $row) {
        $id = (string) $row['monitor_id'];
        $was = board_region_down($state[$id] ?? []);
        $state[$id][(string) $row['region']] = (string) $row['state'];
        $isDown = board_region_down($state[$id]);
        if (!$was && $isDown) {
            $open[$id] = [
                'at' => (int) $row['at_ms'],
                'cause' => board_incident_cause($row),
            ];
        } elseif ($was && !$isDown) {
            unset($open[$id]);
        }
    }
    return $open;
}

function board_incidents(PDO $db, string $userId): array
{
    $metaStmt = $db->prepare(
        'SELECT id::text AS id, name, url, kind, regions
         FROM monitors
         WHERE user_id = :user_id'
    );
    $metaStmt->execute(['user_id' => $userId]);
    $meta = [];
    foreach ($metaStmt->fetchAll() as $row) {
        $meta[(string) $row['id']] = [
            'id' => (string) $row['id'],
            'name' => (string) $row['name'],
            'url' => (string) $row['url'],
            'kind' => (string) $row['kind'],
            'regions' => board_pg_array($row['regions'] ?? null),
        ];
    }

    $prior = $db->prepare(
        'SELECT DISTINCT ON (c.monitor_id, c.region)
            c.monitor_id::text AS monitor_id, c.region, c.state
         FROM check_results c
         INNER JOIN monitors m ON m.id = c.monitor_id
         WHERE m.user_id = :user_id
           AND c.checked_at <= NOW() - INTERVAL \'30 days\'
         ORDER BY c.monitor_id, c.region, c.checked_at DESC'
    );
    $prior->execute(['user_id' => $userId]);
    $state = [];
    foreach ($prior->fetchAll() as $row) {
        $state[(string) $row['monitor_id']][(string) $row['region']] = (string) $row['state'];
    }

    $need = [];
    foreach ($state as $id => $regions) {
        if (board_region_down($regions) && isset($meta[$id])) {
            $need[] = $id;
        }
    }
    $starts = board_incident_starts($db, $userId, $need);
    $open = [];
    foreach ($need as $id) {
        if (!isset($starts[$id])) {
            continue;
        }
        $open[$id] = [
            'meta' => $meta[$id],
            'started' => $starts[$id]['at'],
            'cause' => $starts[$id]['cause'],
        ];
    }

    $checks = $db->prepare(
        'SELECT c.monitor_id::text AS monitor_id, c.region, c.state, c.http_code, c.ms, c.note,
            (EXTRACT(EPOCH FROM c.checked_at) * 1000)::bigint AS at_ms
         FROM check_results c
         INNER JOIN monitors m ON m.id = c.monitor_id
         WHERE m.user_id = :user_id
           AND c.checked_at > NOW() - INTERVAL \'30 days\'
         ORDER BY c.monitor_id, c.checked_at ASC, c.region ASC'
    );
    $checks->execute(['user_id' => $userId]);
    $rows = $checks->fetchAll();
    $incidents = [];
    $count = count($rows);
    $index = 0;
    while ($index < $count) {
        $id = (string) $rows[$index]['monitor_id'];
        $at = (int) $rows[$index]['at_ms'];
        $batch = [];
        while ($index < $count && (string) $rows[$index]['monitor_id'] === $id && (int) $rows[$index]['at_ms'] === $at) {
            $batch[] = $rows[$index];
            $index += 1;
        }
        if (!isset($meta[$id])) {
            continue;
        }
        $was = board_region_down($state[$id] ?? []);
        $trigger = null;
        foreach ($batch as $row) {
            $state[$id][(string) $row['region']] = (string) $row['state'];
            if ($trigger === null && (string) $row['state'] === 'down') {
                $trigger = $row;
            }
        }
        $isDown = board_region_down($state[$id]);
        if (!$was && $isDown) {
            $open[$id] = [
                'meta' => $meta[$id],
                'started' => $at,
                'cause' => board_incident_cause($trigger ?: $batch[0]),
            ];
        } elseif ($was && !$isDown && isset($open[$id])) {
            $incidents[] = board_incident_row($open[$id]['meta'], $open[$id]['started'], $at, $open[$id]['cause']);
            unset($open[$id]);
        }
    }
    foreach ($open as $item) {
        $incidents[] = board_incident_row($item['meta'], $item['started'], null, $item['cause']);
    }
    usort($incidents, static fn (array $a, array $b): int => $b['started'] <=> $a['started']);
    if (count($incidents) > 2000) {
        $incidents = array_slice($incidents, 0, 2000);
    }
    return $incidents;
}

function board_pulse(PDO $db, string $userId, array $incidents): array
{
    $totals = $db->prepare(
        'SELECT
            COUNT(*) FILTER (WHERE c.checked_at > NOW() - INTERVAL \'24 hours\')::int AS day_total,
            COUNT(*) FILTER (WHERE c.checked_at > NOW() - INTERVAL \'24 hours\' AND c.state = \'down\')::int AS day_down,
            COUNT(*)::int AS month_total,
            COUNT(*) FILTER (WHERE c.state = \'down\')::int AS month_down,
            (EXTRACT(EPOCH FROM MIN(c.checked_at)) * 1000)::bigint AS first_ms,
            (EXTRACT(EPOCH FROM MAX(c.checked_at) FILTER (WHERE c.state = \'down\')) * 1000)::bigint AS last_bad_ms
         FROM check_results c
         INNER JOIN monitors m ON m.id = c.monitor_id
         WHERE m.user_id = :user_id
           AND c.checked_at > NOW() - INTERVAL \'30 days\''
    );
    $totals->execute(['user_id' => $userId]);
    $row = $totals->fetch() ?: [];

    $span = $db->prepare(
        'SELECT COALESCE(SUM(EXTRACT(EPOCH FROM (NOW() - first_at))), 0) AS seconds
         FROM (
            SELECT MIN(c.checked_at) AS first_at
            FROM check_results c
            INNER JOIN monitors m ON m.id = c.monitor_id
            WHERE m.user_id = :user_id
              AND c.checked_at > NOW() - INTERVAL \'30 days\'
            GROUP BY c.monitor_id
         ) spans'
    );
    $span->execute(['user_id' => $userId]);
    $seconds = (float) $span->fetchColumn();

    $nowMs = (int) floor(microtime(true) * 1000);
    $dayAgo = $nowMs - 86400000;
    $monthAgo = $nowMs - (30 * 86400000);
    $todayKey = gmdate('Y-m-d');
    $incidentDays = [];
    $byDay = [];
    $monthIncidents = 0;
    $openedToday = 0;
    $dayIncidentCount = 0;
    foreach ($incidents as $item) {
        $started = (int) ($item['started'] ?? 0);
        if ($started < $monthAgo) {
            continue;
        }
        $monthIncidents += 1;
        if ($started >= $dayAgo) {
            $dayIncidentCount += 1;
        }
        $key = gmdate('Y-m-d', (int) floor($started / 1000));
        if (!isset($byDay[$key])) {
            $byDay[$key] = 0;
        }
        $byDay[$key] += 1;
        if ($key === $todayKey) {
            $openedToday += 1;
        }
    }
    foreach ($byDay as $key => $count) {
        $incidentDays[] = [
            'at' => (int) (strtotime($key . ' 00:00:00 UTC') * 1000),
            'incidents' => $count,
        ];
    }

    $uptimeDaysStmt = $db->prepare(
        'SELECT
            (EXTRACT(EPOCH FROM days.day) * 1000)::bigint AS at_ms,
            days.total,
            days.down
         FROM (
            SELECT
                date_trunc(\'day\', c.checked_at) AS day,
                COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE c.state = \'down\')::int AS down
            FROM check_results c
            INNER JOIN monitors m ON m.id = c.monitor_id
            WHERE m.user_id = :user_id
              AND c.checked_at > NOW() - INTERVAL \'14 days\'
            GROUP BY 1
         ) days
         ORDER BY days.day'
    );
    $uptimeDaysStmt->execute(['user_id' => $userId]);
    $uptimeDays = [];
    foreach ($uptimeDaysStmt->fetchAll() as $day) {
        $uptimeDays[] = [
            'at' => (int) $day['at_ms'],
            'total' => (int) $day['total'],
            'down' => (int) $day['down'],
        ];
    }

    $monthTotal = (int) ($row['month_total'] ?? 0);
    $mtbf = null;
    if ($seconds > 0) {
        $hours = $seconds / 3600;
        $mtbf = round($monthIncidents > 0 ? $hours / $monthIncidents : $hours, 2);
    }

    return [
        'dayTotal' => (int) ($row['day_total'] ?? 0),
        'dayDown' => (int) ($row['day_down'] ?? 0),
        'dayIncidents' => $dayIncidentCount,
        'monthTotal' => $monthTotal,
        'monthDown' => (int) ($row['month_down'] ?? 0),
        'monthIncidents' => $monthIncidents,
        'openedToday' => $openedToday,
        'lastDownMs' => isset($row['last_bad_ms']) && $row['last_bad_ms'] !== null ? (int) $row['last_bad_ms'] : null,
        'firstCheckMs' => isset($row['first_ms']) && $row['first_ms'] !== null ? (int) $row['first_ms'] : null,
        'mtbfHours' => $mtbf,
        'uptimeDays' => $uptimeDays,
        'incidentDays' => $incidentDays,
    ];
}

function board_has_monitors_limit(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'monitors_limit'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_monitors_limit(PDO $db, string $userId): int
{
    if (!board_has_monitors_limit($db)) {
        return 50;
    }
    $stmt = $db->prepare(
        'SELECT monitors_limit
         FROM users
         WHERE id = :id
         LIMIT 1'
    );
    $stmt->execute(['id' => $userId]);
    $value = $stmt->fetchColumn();
    if ($value === false) {
        return 50;
    }
    $limit = (int) $value;
    return $limit > 0 ? $limit : 50;
}

function board_has_status_public(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'status_public'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_status_public(PDO $db, string $userId): bool
{
    if (!board_has_status_public($db)) {
        return false;
    }
    $stmt = $db->prepare('SELECT status_public FROM users WHERE id = :id');
    $stmt->execute(['id' => $userId]);
    return board_flag($stmt->fetchColumn());
}

function board_set_status_public(PDO $db, string $userId, array $body): never
{
    if (!board_has_status_public($db)) {
        board_out(['ok' => false, 'error' => 'The public page setting is not in the database yet.'], 500);
    }
    $on = !empty($body['on']);
    $flag = $on ? 'TRUE' : 'FALSE';
    $stmt = $db->prepare('UPDATE users SET status_public = ' . $flag . ', updated_at = NOW() WHERE id = :id');
    $stmt->execute(['id' => $userId]);
    board_out(['ok' => true, 'statusPublic' => $on]);
}

function board_spots(array $rows): array
{
    $out = [];
    foreach ($rows as $row) {
        $out[] = [
            'region' => (string) $row['region'],
            'state' => (string) $row['state'],
            'code' => $row['http_code'] === null ? null : (int) $row['http_code'],
            'ms' => $row['ms'] === null ? null : (int) $row['ms'],
            'at' => (int) $row['at_ms'],
        ];
    }
    return $out;
}

function board_worst(array $rows): ?array
{
    $best = null;
    $rank = -1;
    foreach ($rows as $row) {
        $ms = $row['ms'] === null ? null : (int) $row['ms'];
        $state = (string) $row['state'];
        $score = 0;
        if ($state === 'down') {
            $score = 3;
        } elseif ($state === 'answered' || ($state === 'up' && $ms !== null && $ms >= 2000)) {
            $score = 2;
        } elseif ($state === 'up') {
            $score = 1;
        }
        if ($score > $rank) {
            $rank = $score;
            $best = [
                'at' => (int) $row['at_ms'],
                'state' => $state,
                'code' => $row['http_code'] === null ? null : (int) $row['http_code'],
                'ms' => $ms,
                'note' => (string) $row['note'],
                'region' => (string) $row['region'],
            ];
        }
    }
    return $best;
}

function board_create(PDO $db, string $userId, array $body): never
{
    $limit = board_monitors_limit($db, $userId);
    $count = $db->prepare('SELECT COUNT(*) FROM monitors WHERE user_id = :user_id');
    $count->execute(['user_id' => $userId]);
    if ((int) $count->fetchColumn() >= $limit) {
        board_out(['ok' => false, 'error' => 'You can watch up to ' . $limit . ' monitors.'], 400);
    }

    $fields = board_fields($body);
    $hasExclude = board_has_exclude($db);
    $hasSuccess = board_has_success($db);
    $hasGroupId = board_has_group_id($db) && board_has_groups_table($db);
    $hasFavorite = board_has_favorite($db);
    $groupId = null;
    if ($hasGroupId) {
        $groupId = board_group_id($db, $userId, $fields['group']);
    } elseif ($fields['group'] !== '') {
        board_out(['ok' => false, 'error' => 'Groups need the latest database update.'], 409);
    }
    if ($fields['exclude'] && !$hasExclude) {
        board_out(['ok' => false, 'error' => 'Excluded codes need the latest database update.'], 409);
    }
    if ($fields['success'] && !$hasSuccess) {
        board_out(['ok' => false, 'error' => 'Success codes need the latest database update.'], 409);
    }

    if ($hasExclude && $hasSuccess && $hasGroupId) {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify, exclude, success_codes, group_id'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify, CAST(:exclude AS integer[]), CAST(:success_codes AS integer[]), :group_id'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
            'exclude' => board_pg_ints($fields['exclude']),
            'success_codes' => board_pg_ints($fields['success']),
            'group_id' => $groupId,
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    } elseif ($hasExclude && $hasGroupId) {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify, exclude, group_id'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify, CAST(:exclude AS integer[]), :group_id'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
            'exclude' => board_pg_ints($fields['exclude']),
            'group_id' => $groupId,
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    } elseif ($hasSuccess && $hasGroupId) {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify, success_codes, group_id'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify, CAST(:success_codes AS integer[]), :group_id'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
            'success_codes' => board_pg_ints($fields['success']),
            'group_id' => $groupId,
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    } elseif ($hasGroupId) {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify, group_id'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify, :group_id'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
            'group_id' => $groupId,
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    } elseif ($hasExclude && $hasSuccess) {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify, exclude, success_codes'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify, CAST(:exclude AS integer[]), CAST(:success_codes AS integer[])'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
            'exclude' => board_pg_ints($fields['exclude']),
            'success_codes' => board_pg_ints($fields['success']),
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    } elseif ($hasExclude) {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify, exclude'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify, CAST(:exclude AS integer[])'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
            'exclude' => board_pg_ints($fields['exclude']),
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    } elseif ($hasSuccess) {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify, success_codes'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify, CAST(:success_codes AS integer[])'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
            'success_codes' => board_pg_ints($fields['success']),
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    } else {
        $sql = 'INSERT INTO monitors (user_id, name, url, kind, phrase, port, interval_ms, regions, notify'
            . ($hasFavorite ? ', favorite' : '')
            . ')
                VALUES (:user_id, :name, :url, :kind, :phrase, :port, :interval_ms, CAST(:regions AS text[]), :notify'
            . ($hasFavorite ? ', :favorite' : '')
            . ')';
        $params = [
            'user_id' => $userId,
            'name' => $fields['name'],
            'url' => $fields['url'],
            'kind' => $fields['kind'],
            'phrase' => $fields['phrase'],
            'port' => $fields['port'],
            'interval_ms' => $fields['interval'],
            'regions' => board_pg_text($fields['regions']),
            'notify' => 'email',
        ];
        if ($hasFavorite) {
            $params['favorite'] = $fields['favorite'];
        }
    }

    $stmt = $db->prepare($sql);
    $stmt->execute($params);
    board_out(['ok' => true]);
}

function board_update(PDO $db, string $userId, array $body): never
{
    $id = board_id($body);
    $name = board_clip((string) ($body['name'] ?? ''), 80);
    $interval = board_interval($body['interval'] ?? 0);
    $group = board_group((string) ($body['group'] ?? ''));
    $hasGroupId = board_has_group_id($db) && board_has_groups_table($db);
    $groupId = null;
    if ($hasGroupId) {
        $groupId = board_group_id($db, $userId, $group);
    } elseif ($group !== '') {
        board_out(['ok' => false, 'error' => 'Groups need the latest database update.'], 409);
    }
    $current = board_owned($db, $userId, $id);
    if ($name === '') {
        $name = board_host($current['url']);
    }
    if ($hasGroupId) {
        $stmt = $db->prepare(
            'UPDATE monitors SET name = :name, interval_ms = :interval_ms, group_id = :group_id, updated_at = NOW()
             WHERE id = :id AND user_id = :user_id'
        );
        $stmt->execute([
            'name' => $name,
            'interval_ms' => $interval,
            'group_id' => $groupId,
            'id' => $id,
            'user_id' => $userId,
        ]);
    } else {
        $stmt = $db->prepare(
            'UPDATE monitors SET name = :name, interval_ms = :interval_ms, updated_at = NOW()
             WHERE id = :id AND user_id = :user_id'
        );
        $stmt->execute([
            'name' => $name,
            'interval_ms' => $interval,
            'id' => $id,
            'user_id' => $userId,
        ]);
    }
    board_out(['ok' => true]);
}

function board_pause(PDO $db, string $userId, array $body): never
{
    $id = board_id($body);
    board_owned($db, $userId, $id);
    $stmt = $db->prepare(
        'UPDATE monitors SET paused = NOT paused, updated_at = NOW() WHERE id = :id AND user_id = :user_id'
    );
    $stmt->execute(['id' => $id, 'user_id' => $userId]);
    board_out(['ok' => true]);
}

function board_favorite(PDO $db, string $userId, array $body): never
{
    if (!board_has_favorite($db)) {
        board_out(['ok' => false, 'error' => 'Favorites need the latest database update.'], 409);
    }
    $id = board_id($body);
    board_owned($db, $userId, $id);
    $stmt = $db->prepare(
        'UPDATE monitors SET favorite = NOT favorite, updated_at = NOW() WHERE id = :id AND user_id = :user_id'
    );
    $stmt->execute(['id' => $id, 'user_id' => $userId]);
    board_out(['ok' => true]);
}

function board_delete(PDO $db, string $userId, array $body): never
{
    $id = board_id($body);
    $stmt = $db->prepare('DELETE FROM monitors WHERE id = :id AND user_id = :user_id');
    $stmt->execute(['id' => $id, 'user_id' => $userId]);
    if ($stmt->rowCount() < 1) {
        board_out(['ok' => false, 'error' => 'That monitor is not on your account.'], 404);
    }
    board_out(['ok' => true]);
}

function board_owned(PDO $db, string $userId, string $id): array
{
    $stmt = $db->prepare('SELECT url FROM monitors WHERE id = :id AND user_id = :user_id');
    $stmt->execute(['id' => $id, 'user_id' => $userId]);
    $row = $stmt->fetch();
    if (!$row) {
        board_out(['ok' => false, 'error' => 'That monitor is not on your account.'], 404);
    }
    return $row;
}

function board_id(array $body): string
{
    $id = strtolower(trim((string) ($body['id'] ?? '')));
    if (!preg_match('/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/', $id)) {
        board_out(['ok' => false, 'error' => 'That monitor is not on your account.'], 400);
    }
    return $id;
}

function board_fields(array $body): array
{
    $kind = (string) ($body['kind'] ?? 'website');
    if (!in_array($kind, BOARD_KINDS, true)) {
        $kind = 'website';
    }
    $interval = board_interval($body['interval'] ?? 0);

    $regions = [];
    $incoming = is_array($body['regions'] ?? null) ? $body['regions'] : [];
    foreach ($incoming as $region) {
        $region = (string) $region;
        if (in_array($region, BOARD_REGIONS, true) && !in_array($region, $regions, true)) {
            $regions[] = $region;
        }
    }
    if (!$regions) {
        board_out(['ok' => false, 'error' => 'Pick at least one region.'], 400);
    }

    $phrase = '';
    $port = 0;
    $exclude = [];
    $success = [];
    $url = trim((string) ($body['url'] ?? ''));

    if ($kind === 'port') {
        $port = (int) ($body['port'] ?? 0);
        if ($port < 1 || $port > 65535) {
            board_out(['ok' => false, 'error' => 'Enter a port from 1 to 65535.'], 400);
        }
        $url = board_port_url($url, $port);
        if ($url === '') {
            board_out(['ok' => false, 'error' => 'That host cannot be checked.'], 400);
        }
    } else {
        $url = board_http_url($url);
        if ($url === '') {
            board_out(['ok' => false, 'error' => 'That address cannot be checked.'], 400);
        }
    }

    if ($kind === 'keyword') {
        $phrase = board_clip((string) ($body['phrase'] ?? ''), 120);
        if ($phrase === '') {
            board_out(['ok' => false, 'error' => 'Type the phrase this page must contain.'], 400);
        }
    }

    if ($kind === 'website' || $kind === 'api') {
        $exclude = board_exclude($body['exclude'] ?? []);
        if ($exclude === null) {
            board_out(['ok' => false, 'error' => 'Enter status codes from 100 to 599, separated by commas.'], 400);
        }
        $success = board_exclude($body['success'] ?? []);
        if ($success === null) {
            board_out(['ok' => false, 'error' => 'Enter success codes from 100 to 599, separated by commas.'], 400);
        }
    }

    $name = board_clip((string) ($body['name'] ?? ''), 80);
    $group = board_group((string) ($body['group'] ?? ''));
    $favorite = !empty($body['favorite']);
    if ($name === '') {
        $name = board_host($url);
    }

    return [
        'name' => $name,
        'url' => $url,
        'kind' => $kind,
        'phrase' => $phrase,
        'port' => $port,
        'interval' => $interval,
        'regions' => $regions,
        'exclude' => $exclude,
        'success' => $success,
        'group' => $group,
        'favorite' => $favorite,
    ];
}

function board_group(string $value): string
{
    return board_clip(trim($value), 60);
}

function board_group_id(PDO $db, string $userId, string $group): ?string
{
    if ($group === '') {
        return null;
    }
    $find = $db->prepare('SELECT id::text AS id FROM monitor_groups WHERE user_id = :user_id AND name = :name');
    $find->execute([
        'user_id' => $userId,
        'name' => $group,
    ]);
    $id = $find->fetchColumn();
    if (is_string($id) && $id !== '') {
        return $id;
    }

    $create = $db->prepare(
        'INSERT INTO monitor_groups (user_id, name) VALUES (:user_id, :name)
         ON CONFLICT (user_id, name) DO UPDATE SET updated_at = NOW()
         RETURNING id::text'
    );
    $create->execute([
        'user_id' => $userId,
        'name' => $group,
    ]);
    $newId = $create->fetchColumn();
    return is_string($newId) && $newId !== '' ? $newId : null;
}

function board_exclude(mixed $value): ?array
{
    if (is_string($value)) {
        $value = preg_split('/[\s,]+/', trim($value)) ?: [];
    }
    if (!is_array($value)) {
        return null;
    }
    $out = [];
    foreach ($value as $item) {
        if ($item === '' || $item === null) {
            continue;
        }
        if (is_string($item) && !preg_match('/^\d{3}$/', $item) && !is_int($item)) {
            return null;
        }
        $code = (int) $item;
        if ($code < 100 || $code > 599) {
            return null;
        }
        if (!in_array($code, $out, true)) {
            $out[] = $code;
        }
    }
    return $out;
}

function board_interval(mixed $value): int
{
    $interval = (int) $value;
    $allowed = [60000, 300000, 900000, 1800000, 3600000];
    if (!in_array($interval, $allowed, true)) {
        board_out(['ok' => false, 'error' => 'Pick one of: 60 sec, 5 min, 15 min, 30 min, 60 min.'], 400);
    }
    return $interval;
}

function board_http_url(string $value): string
{
    if (strlen($value) > 2000) {
        return '';
    }
    $parts = parse_url($value);
    if (!is_array($parts)) {
        return '';
    }
    $scheme = strtolower((string) ($parts['scheme'] ?? ''));
    $host = (string) ($parts['host'] ?? '');
    if (($scheme !== 'http' && $scheme !== 'https') || $host === '' || board_blocked($host)) {
        return '';
    }
    if (!empty($parts['user']) || !empty($parts['pass'])) {
        return '';
    }
    return $value;
}

function board_port_url(string $value, int $port): string
{
    $value = trim($value);
    if ($value === '') {
        return '';
    }
    if (!preg_match('#^https?://#i', $value)) {
        $value = 'http://' . $value;
    }
    $parts = parse_url($value);
    if (!is_array($parts)) {
        return '';
    }
    $scheme = strtolower((string) ($parts['scheme'] ?? ''));
    $host = (string) ($parts['host'] ?? '');
    if (($scheme !== 'http' && $scheme !== 'https') || $host === '' || board_blocked($host)) {
        return '';
    }
    return $scheme . '://' . $host . ':' . $port . '/';
}

function board_blocked(string $host): bool
{
    $host = strtolower(trim($host, '[]'));
    if ($host === '' || $host === 'localhost' || str_ends_with($host, '.localhost') || str_ends_with($host, '.local')) {
        return true;
    }
    if ($host === '0.0.0.0' || $host === '::' || $host === '::1') {
        return true;
    }
    if (preg_match('/^127\./', $host) || preg_match('/^10\./', $host) || preg_match('/^192\.168\./', $host) || preg_match('/^169\.254\./', $host)) {
        return true;
    }
    if (preg_match('/^172\.(1[6-9]|2\d|3[0-1])\./', $host)) {
        return true;
    }
    if (str_starts_with($host, 'fc') || str_starts_with($host, 'fd') || str_starts_with($host, 'fe80:')) {
        return true;
    }
    return false;
}

function board_host(string $url): string
{
    $host = (string) parse_url($url, PHP_URL_HOST);
    return $host !== '' ? $host : $url;
}

function board_clip(string $value, int $max): string
{
    $value = trim($value);
    if (mb_strlen($value) > $max) {
        return mb_substr($value, 0, $max);
    }
    return $value;
}

function board_activity(PDO $db, string $userId, array $body): never
{
    $id = board_id($body);
    board_owned($db, $userId, $id);
    $started = (int) ($body['started'] ?? 0);
    if ($started < 1) {
        board_out(['ok' => false, 'error' => 'That incident could not be read.'], 400);
    }
    $resolved = null;
    if (array_key_exists('resolved', $body) && $body['resolved'] !== null && $body['resolved'] !== '') {
        $resolved = (int) $body['resolved'];
        if ($resolved < $started) {
            $resolved = $started;
        }
    }

    $farmed = board_activity_farmed($db, $userId, $id, $started, $resolved);
    $synth = board_activity_from_checks($db, $userId, $id, $started, $resolved);
    $items = board_activity_merge($farmed, $synth);
    board_out(['ok' => true, 'activity' => $items]);
}

function board_has_activity(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'incident_activity'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_activity_farmed(PDO $db, string $userId, string $id, int $started, ?int $resolved): array
{
    if (!board_has_activity($db)) {
        return [];
    }
    $exchange = board_has_exchange($db)
        ? ', a.request_url, a.request_headers, a.response_status, a.response_headers, a.response_body'
        : '';
    $sql = 'SELECT a.kind, a.title, a.status, a.region, m.url, m.kind AS monitor_kind,
            (EXTRACT(EPOCH FROM a.created_at) * 1000)::bigint AS at_ms' . $exchange . '
         FROM incident_activity a
         INNER JOIN monitors m ON m.id = a.monitor_id
         WHERE a.monitor_id = :id
           AND m.user_id = :user_id
           AND a.created_at >= to_timestamp(:started / 1000.0)';
    $params = ['id' => $id, 'user_id' => $userId, 'started' => $started];
    if ($resolved !== null) {
        $sql .= ' AND a.created_at <= to_timestamp(:resolved / 1000.0)';
        $params['resolved'] = $resolved;
    }
    $sql .= ' ORDER BY a.created_at DESC LIMIT 120';
    $stmt = $db->prepare($sql);
    $stmt->execute($params);
    $out = [];
    foreach ($stmt->fetchAll() as $row) {
        if ((string) $row['kind'] === 'recover') {
            continue;
        }
        $title = trim((string) $row['title']);
        if ($title === '') {
            continue;
        }
        $item = [
            'at' => (int) $row['at_ms'],
            'title' => $title,
            'status' => strtoupper(trim((string) $row['status'])),
            'region' => (string) $row['region'],
            'kind' => (string) $row['kind'],
            'request' => null,
            'response' => null,
        ];
        if ((string) $row['kind'] !== 'email') {
            $stored = board_stored_exchange($row);
            if ($stored !== null) {
                $item['request'] = $stored['request'];
                $item['response'] = $stored['response'];
            } else {
                $item['request'] = board_thin_request((string) ($row['monitor_kind'] ?? ''), (string) ($row['url'] ?? ''));
                $item['response'] = board_thin_response(null);
            }
        }
        $out[] = $item;
    }
    return $out;
}

function board_has_exchange(PDO $db): bool
{
    static $known = null;
    if ($known !== null) {
        return $known;
    }
    $stmt = $db->query("SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'incident_activity' AND column_name = 'request_url'");
    $known = (bool) $stmt->fetchColumn();
    return $known;
}

function board_activity_from_checks(PDO $db, string $userId, string $id, int $started, ?int $resolved): array
{
    $sql = 'SELECT c.state, c.http_code, c.ms, c.note, c.region, m.url, m.kind AS monitor_kind,
            (EXTRACT(EPOCH FROM c.checked_at) * 1000)::bigint AS at_ms
         FROM check_results c
         INNER JOIN monitors m ON m.id = c.monitor_id
         WHERE c.monitor_id = :id
           AND m.user_id = :user_id
           AND c.checked_at >= to_timestamp(:started / 1000.0)';
    $params = ['id' => $id, 'user_id' => $userId, 'started' => $started];
    if ($resolved !== null) {
        $sql .= ' AND c.checked_at <= to_timestamp(:resolved / 1000.0)';
        $params['resolved'] = $resolved;
    }
    $sql .= ' ORDER BY c.checked_at DESC LIMIT 400';
    $stmt = $db->prepare($sql);
    $stmt->execute($params);
    $rows = array_reverse($stmt->fetchAll());
    if (!$rows) {
        return [];
    }

    $before = $db->prepare(
        'SELECT c.state, c.ms
         FROM check_results c
         INNER JOIN monitors m ON m.id = c.monitor_id
         WHERE c.monitor_id = :id
           AND m.user_id = :user_id
           AND c.checked_at < to_timestamp(:at / 1000.0)
         ORDER BY c.checked_at DESC
         LIMIT 1'
    );
    $before->execute([
        'id' => $id,
        'user_id' => $userId,
        'at' => (int) $rows[0]['at_ms'],
    ]);
    $prior = $before->fetch();
    $open = $prior ? board_activity_bad($prior['state'], $prior['ms']) : false;
    $out = [];
    foreach ($rows as $row) {
        $bad = board_activity_bad($row['state'], $row['ms']);
        if (!$bad) {
            $open = false;
            continue;
        }
        $kind = $open ? 'confirm' : 'detect';
        $open = true;
        $out[] = [
            'at' => (int) $row['at_ms'],
            'title' => board_activity_title($row, $kind),
            'status' => '',
            'region' => (string) $row['region'],
            'kind' => $kind,
            'request' => board_thin_request((string) ($row['monitor_kind'] ?? ''), (string) ($row['url'] ?? '')),
            'response' => board_thin_response($row['http_code'] === null ? null : (int) $row['http_code']),
        ];
    }
    return $out;
}

function board_activity_merge(array $farmed, array $synth): array
{
    $out = $farmed;
    foreach ($synth as $row) {
        $dupAt = null;
        foreach ($out as $index => $have) {
            if (($have['kind'] ?? '') === 'email') {
                continue;
            }
            if (($have['region'] ?? '') !== ($row['region'] ?? '')) {
                continue;
            }
            if (abs((int) $have['at'] - (int) $row['at']) < 30000) {
                $dupAt = $index;
                break;
            }
        }
        if ($dupAt === null) {
            $out[] = $row;
            continue;
        }
        $current = $out[$dupAt]['response'] ?? null;
        $incoming = $row['response'] ?? null;
        if (is_array($current) && empty($current['kept']) && is_array($incoming) && $incoming['status'] !== null && $current['status'] === null) {
            $out[$dupAt]['response']['status'] = $incoming['status'];
        }
    }
    usort($out, static fn (array $a, array $b): int => $b['at'] <=> $a['at']);
    if (count($out) > 120) {
        $out = array_slice($out, 0, 120);
    }
    $clean = [];
    foreach ($out as $row) {
        $clean[] = [
            'at' => (int) $row['at'],
            'title' => (string) $row['title'],
            'status' => (string) $row['status'],
            'region' => (string) ($row['region'] ?? ''),
            'request' => $row['request'] ?? null,
            'response' => $row['response'] ?? null,
        ];
    }
    return $clean;
}

function board_stored_exchange(array $row): ?array
{
    if (!array_key_exists('request_url', $row)) {
        return null;
    }
    $url = trim((string) $row['request_url']);
    if ($url === '') {
        return null;
    }
    $packed = json_decode((string) ($row['request_headers'] ?? ''), true);
    $method = 'GET';
    $headers = [];
    if (is_array($packed) && isset($packed['headers']) && is_array($packed['headers'])) {
        $method = (string) ($packed['method'] ?? 'GET') === 'TCP' ? 'TCP' : 'GET';
        $headers = board_header_map($packed['headers']);
    }
    $responseHeaders = json_decode((string) ($row['response_headers'] ?? ''), true);
    return [
        'request' => [
            'method' => $method,
            'url' => $url,
            'headers' => $headers,
        ],
        'response' => [
            'status' => $row['response_status'] === null || $row['response_status'] === '' ? null : (int) $row['response_status'],
            'headers' => board_header_map(is_array($responseHeaders) ? $responseHeaders : []),
            'body' => (string) ($row['response_body'] ?? ''),
            'kept' => true,
        ],
    ];
}

function board_thin_request(string $kind, string $url): array
{
    $port = $kind === 'port';
    return [
        'method' => $port ? 'TCP' : 'GET',
        'url' => $url,
        'headers' => $port ? [] : ['User-Agent' => 'Atalaya', 'Accept' => '*/*'],
    ];
}

function board_thin_response(?int $status): array
{
    return [
        'status' => $status,
        'headers' => [],
        'body' => '',
        'kept' => false,
    ];
}

function board_header_map(array $headers): array
{
    $out = [];
    foreach ($headers as $name => $value) {
        $name = trim((string) $name);
        if ($name === '' || isset($out[$name]) || count($out) >= 40) {
            continue;
        }
        $out[$name] = trim((string) $value);
    }
    return $out;
}

function board_activity_bad(mixed $state, mixed $ms): bool
{
    $state = (string) $state;
    if ($state === 'down' || $state === 'answered') {
        return true;
    }
    return $state === 'up' && $ms !== null && (int) $ms >= 2000;
}

function board_activity_title(array $row, string $kind): string
{
    $places = [
        'frankfurt' => 'Frankfurt, Germany',
        'capetown' => 'Cape Town, South Africa',
        'singapore' => 'Singapore',
        'sydney' => 'Sydney, Australia',
    ];
    $region = (string) ($row['region'] ?? '');
    $place = $places[$region] ?? ($region !== '' ? $region : 'an unknown region');
    if ($kind === 'recover') {
        return 'Up confirmed by ' . $place;
    }
    $verb = $kind === 'detect' ? 'detected' : 'confirmed';
    return board_activity_reason($row) . ' ' . $verb . ' by ' . $place;
}

function board_activity_reason(array $row): string
{
    $state = (string) ($row['state'] ?? '');
    $ms = $row['ms'] === null ? null : (int) $row['ms'];
    if ($state === 'answered' || ($state === 'up' && $ms !== null && $ms >= 2000)) {
        return 'Slow response';
    }
    $reasons = [
        400 => 'Bad Request',
        401 => 'Unauthorized',
        403 => 'Forbidden',
        404 => 'Not Found',
        408 => 'Request Timeout',
        409 => 'Conflict',
        410 => 'Gone',
        429 => 'Too Many Requests',
        500 => 'Internal Server Error',
        502 => 'Bad Gateway',
        503 => 'Service Unavailable',
        504 => 'Gateway Timeout',
    ];
    if ($row['http_code'] !== null) {
        $code = (int) $row['http_code'];
        if (isset($reasons[$code])) {
            return $code . ' ' . $reasons[$code];
        }
        if ($code >= 100 && $code <= 599) {
            return (string) $code;
        }
    }
    $note = (string) ($row['note'] ?? '');
    if ($note === 'timed out') {
        return 'Request timed out';
    }
    if ($note === 'closed') {
        return 'Port closed';
    }
    if ($note === 'phrase missing') {
        return 'Keyword missing';
    }
    if ($note === 'excluded') {
        return 'Excluded status';
    }
    if ($note === 'unexpected status') {
        return 'Unexpected status';
    }
    return 'No response';
}

function board_flag(mixed $value): bool
{
    return $value === true || $value === 1 || $value === '1' || $value === 't' || $value === 'true';
}

function board_pg_array(?string $raw): array
{
    if ($raw === null) {
        return [];
    }
    $raw = trim($raw);
    if ($raw === '' || $raw === '{}') {
        return [];
    }
    if ($raw[0] === '{') {
        $raw = substr($raw, 1, -1);
    }
    if ($raw === '') {
        return [];
    }
    $items = str_getcsv($raw, ',', '"', '\\');
    $out = [];
    foreach ($items as $item) {
        $item = trim((string) $item, " \t\"");
        if ($item !== '') {
            $out[] = $item;
        }
    }
    return $out;
}

function board_pg_text(array $items): string
{
    $out = [];
    foreach ($items as $item) {
        $out[] = '"' . str_replace(['\\', '"'], ['\\\\', '\\"'], (string) $item) . '"';
    }
    return '{' . implode(',', $out) . '}';
}

function board_pg_ints(array $items): string
{
    $out = [];
    foreach ($items as $item) {
        $out[] = (string) (int) $item;
    }
    return '{' . implode(',', $out) . '}';
}
