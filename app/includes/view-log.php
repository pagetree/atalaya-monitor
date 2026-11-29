<section id="view-log" hidden>
  <div class="bar incidents-bar">
    <h2 id="log-title"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 2.5h6.2L13 5.3V13.5H4z"/><path d="M10 2.5V5.5h3M6 8h4M6 10.5h4"/></svg>Logs</h2>
    <div class="incidents-filters" role="group" aria-label="Log filters">
      <label class="incident-filter">
        <span>Result</span>
        <select id="log-result" aria-label="Filter by result">
          <option value="all">All</option>
          <option value="up">Up</option>
          <option value="slow">Slow</option>
          <option value="down">Down</option>
        </select>
      </label>
      <label class="incident-filter">
        <span>Monitor</span>
        <select id="log-monitor" aria-label="Filter by monitor">
          <option value="all">All monitors</option>
        </select>
      </label>
    </div>
  </div>
  <p id="log-status" class="hint" hidden>Checking.</p>
  <div class="data-sheet">
    <table class="sheet" aria-labelledby="log-title">
      <thead>
        <tr>
          <th scope="col">When</th>
          <th scope="col">Monitor</th>
          <th scope="col">Result</th>
          <th scope="col">Detail</th>
        </tr>
      </thead>
      <tbody id="log-rows"></tbody>
    </table>
  </div>
  <nav class="log-pager" id="log-pager" aria-label="Log pages" hidden>
    <p class="log-pager-meta" id="log-pager-meta"></p>
    <div class="log-pager-actions">
      <button type="button" data-action="log-prev" id="log-prev">Previous</button>
      <button type="button" data-action="log-next" id="log-next">Next</button>
    </div>
  </nav>
</section>
