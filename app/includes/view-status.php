<section id="view-status" hidden>
  <div id="status-offer" class="status-offer" hidden>
    <article class="status-offer-card">
      <div class="status-preview" aria-hidden="true">
        <p class="status-preview-note">Preview</p>
        <div class="status-preview-board">
          <p class="status-preview-banner">All systems operational</p>
          <ul>
            <li><span class="status-preview-track w1"></span><span class="pill pill-up"><span class="dot"></span>Up</span></li>
            <li><span class="status-preview-track w2"></span><span class="pill pill-up"><span class="dot"></span>Up</span></li>
            <li><span class="status-preview-track w3"></span><span class="pill pill-slow"><span class="dot"></span>Slow</span></li>
          </ul>
        </div>
      </div>
      <div class="status-offer-copy">
        <h2>Share a status page</h2>
        <p>Turn this on and visitors can see whether your services are up. The page stays off until you choose it.</p>
        <button type="button" class="solid" id="status-on" data-action="status-on">Activate the public page</button>
      </div>
    </article>
  </div>
  <div id="status-live" hidden>
    <div class="public-board">
      <p id="status-banner" class="status-line" role="status">No services yet</p>
      <ul id="status-list" class="status-list"></ul>
    </div>
    <p class="status-off-row"><button type="button" class="status-off" id="status-off" data-action="status-off">Turn the public page off</button></p>
  </div>
</section>
