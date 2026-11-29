export var KEY = 'atalaya.v1';
export var INTERVALS = [
  [60000, '60 sec'],
  [300000, '5 min'],
  [900000, '15 min'],
  [1800000, '30 min'],
  [3600000, '60 min']
];
export var STATES = { up: 1, down: 1, answered: 1 };

export var state = {
  monitors: [],
  groups: [],
  log: [],
  activityKey: '',
  activityItems: null,
  activityError: '',
  activityAt: 0,
  activityLoadingKey: '',
  activityPick: 0,
  exchangeRequest: 'url',
  exchangeResponse: 'body',
  settings: { interval: 300000, period: 24 },
  statusPublic: null,
  monitorsLimit: 50,
  pulse: null,
  incidents: [],
  boardReady: false,
  filter: '',
  incidentStatus: 'all',
  incidentMonitor: 'all',
  logResult: 'all',
  logMonitor: 'all',
  logPage: 1,
  logPageSize: 25,
  saving: false,
  pendingRemove: null,
  editId: null,
  moreId: null,
  bulkOpen: false,
  pendingBulkRemove: false,
  selected: {},
  returnFocus: null
};

export var els = {};
