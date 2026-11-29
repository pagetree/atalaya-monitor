<section id="view-main">
  <div class="kpis" aria-label="Live account figures">
    <article class="kpi kpi-status" id="kpi-status" aria-live="polite">
      <h3>Current status</h3>
      <p class="kpi-quiet">Loading your monitors.</p>
    </article>
    <article class="kpi kpi-day" id="kpi-day" aria-live="polite">
      <h3>Last 24 hours</h3>
      <p class="kpi-quiet">Loading recent checks.</p>
    </article>
    <article class="kpi" id="kpi-uptime" aria-live="polite">
      <h3>Uptime</h3>
      <p class="kpi-quiet">Loading the last 30 days.</p>
    </article>
    <article class="kpi" id="kpi-incidents" aria-live="polite">
      <h3>Incidents</h3>
      <p class="kpi-quiet">Loading incidents.</p>
    </article>
  </div>
  <div class="columns">
    <section class="col">
      <h3><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.2 1.4"/></svg>Recent Events</h3>
      <ul id="recent" class="events"></ul>
      <p class="more-link"><a href="#log"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>View logs</a></p>
    </section>
    <section class="col">
      <h3><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M9 1.5L4 9h4l-1 5.5L12 7H8l1-5.5z"/></svg>Quick Actions</h3>
      <ul class="qa">
        <li>
          <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v12M2 8h12" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
          <a href="#add">Add a new monitor</a>
        </li>
        <li>
          <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="3.5" width="13" height="9" fill="none" stroke="currentColor" stroke-width="1.3"/><path d="M2 4l6 5 6-5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg>
          <a href="#incidents">View incidents</a>
        </li>
        <li>
          <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M2.6 8h10.8M8 2.6c1.6 1.8 2.4 3.6 2.4 5.4S9.6 11.6 8 13.4C6.4 11.6 5.6 9.8 5.6 8S6.4 4.4 8 2.6z" fill="none" stroke="currentColor" stroke-width="1.2"/></svg>
          <a href="#status">Open the public status page</a>
        </li>
      </ul>
    </section>
    <aside class="col about">
      <h3><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.5"/><path d="M8 7.2V11.2M8 5h.01"/></svg>About atalaya</h3>
      <p>A simple and free monitoring service for developers. It shows when your sites, APIs or services go down.</p>
      <hr>
      <p>No ads. No nonsense. 100% free.</p>
      <p class="heart"><span aria-hidden="true">♥</span> Built for developers.</p>
    </aside>
  </div>
</section>
