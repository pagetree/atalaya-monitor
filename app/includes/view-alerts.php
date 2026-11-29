<section id="view-alerts" hidden>
  <div class="bar incidents-bar">
    <h2 id="incidents-title"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.2a3.6 3.6 0 0 1 3.6 3.6v2.2l1.2 2H3.2l1.2-2V5.8A3.6 3.6 0 0 1 8 2.2z"/><path d="M6.6 12.2a1.5 1.5 0 0 0 2.8 0"/></svg>Incidents</h2>
    <div class="incidents-filters" role="group" aria-label="Incident filters">
      <label class="incident-filter">
        <span>Status</span>
        <select id="incident-status" aria-label="Filter by status">
          <option value="all">All</option>
          <option value="ongoing">Ongoing</option>
          <option value="resolved">Resolved</option>
        </select>
      </label>
      <label class="incident-filter">
        <span>Monitor</span>
        <select id="incident-monitor" aria-label="Filter by monitor">
          <option value="all">All monitors</option>
        </select>
      </label>
    </div>
  </div>
  <div class="data-sheet">
    <table class="sheet" aria-labelledby="incidents-title">
      <thead>
        <tr>
          <th scope="col">Status</th>
          <th scope="col">Monitor</th>
          <th scope="col">Root Cause</th>
          <th scope="col">Comments</th>
          <th scope="col">Started</th>
          <th scope="col">Resolved</th>
          <th scope="col">Duration</th>
          <th scope="col">Visibility</th>
        </tr>
      </thead>
      <tbody id="incident-rows"></tbody>
    </table>
  </div>
</section>
