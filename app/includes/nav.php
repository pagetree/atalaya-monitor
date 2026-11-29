<?php

$navBase = (string) ($navBase ?? '');
$settingsTab = (string) ($settingsTab ?? '');
$board = $navBase === '' ? '' : $navBase;

$settingsMenu = [
    [
        'href' => 'settings.php?tab=profile',
        'label' => 'Profile',
        'icon' => '<circle cx="8" cy="5.4" r="2.2"/><path d="M3.4 13.2c.7-2.3 2.4-3.4 4.6-3.4s3.9 1.1 4.6 3.4"/>',
        'current' => $settingsTab === 'profile',
    ],
    [
        'href' => 'settings.php?tab=notifications',
        'label' => 'Notifications',
        'icon' => '<path d="M8 2.2a3.6 3.6 0 0 1 3.6 3.6v2.2l1.2 2H3.2l1.2-2V5.8A3.6 3.6 0 0 1 8 2.2z"/><path d="M6.6 12.2a1.5 1.5 0 0 0 2.8 0"/>',
        'current' => $settingsTab === 'notifications',
    ],
    [
        'href' => 'settings.php?tab=support',
        'label' => 'Support',
        'icon' => '<circle cx="8" cy="8" r="5.2"/><circle cx="8" cy="8" r="2"/><path d="M4.2 4.2l2.2 2.2M11.8 4.2l-2.2 2.2M4.2 11.8l2.2-2.2M11.8 11.8l-2.2-2.2"/>',
        'current' => $settingsTab === 'support',
    ],
];

$settingsOn = false;
foreach ($settingsMenu as $row) {
    if (!empty($row['current'])) {
        $settingsOn = true;
    }
}

return [
    [
        'href' => $board . '#main',
        'label' => 'Main',
        'icon' => '<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>',
    ],
    [
        'href' => $board . '#monitors',
        'label' => 'Monitors',
        'icon' => '<path d="M2 4h12M2 8h12M2 12h12"/>',
    ],
    [
        'href' => $board . '#incidents',
        'label' => 'Incidents',
        'icon' => '<path d="M8 2.2a3.6 3.6 0 0 1 3.6 3.6v2.2l1.2 2H3.2l1.2-2V5.8A3.6 3.6 0 0 1 8 2.2z"/><path d="M6.6 12.2a1.5 1.5 0 0 0 2.8 0"/>',
    ],
    [
        'href' => $board . '#log',
        'label' => 'Logs',
        'icon' => '<path d="M4 2.5h6.2L13 5.3V13.5H4z"/><path d="M10 2.5V5.5h3M6 8h4M6 10.5h4"/>',
    ],
    [
        'href' => $board . '#status',
        'label' => 'Public Status Page',
        'icon' => '<circle cx="8" cy="8" r="5.5"/><path d="M2.6 8h10.8M8 2.6c1.6 1.8 2.4 3.6 2.4 5.4S9.6 11.6 8 13.4C6.4 11.6 5.6 9.8 5.6 8S6.4 4.4 8 2.6z"/>',
    ],
    [
        'href' => 'settings.php?tab=profile',
        'label' => 'Settings',
        'icon' => '<circle cx="8" cy="8" r="2.1"/><path d="M8 1.7v1.7M8 12.6v1.7M1.7 8h1.7M12.6 8h1.7M3.4 3.4l1.2 1.2M11.4 11.4l1.2 1.2M12.6 3.4l-1.2 1.2M4.6 11.4l-1.2 1.2"/>',
        'current' => $settingsOn,
        'menu' => $settingsMenu,
    ],
];
