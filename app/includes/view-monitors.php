<section id="view-monitors" hidden>
  <div class="section-head">
    <div class="monitors-heading">
      <h3 id="monitors-title"><input type="checkbox" id="check-all" class="monitor-check" aria-label="Select all monitors"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h12M2 12h12"/></svg><span id="monitors-count">Monitors (0)</span></h3>
      <span class="monitor-bulk-wrap" id="monitor-bulk" hidden>
        <button type="button" class="monitor-bulk-btn" id="bulk-more" data-action="bulk-more" aria-haspopup="menu" aria-expanded="false">Actions<svg class="ico monitor-bulk-caret" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg></button>
        <span class="monitor-menu monitor-bulk-menu" id="bulk-menu" role="menu" hidden></span>
      </span>
    </div>
    <a class="add-link" href="#add"><svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>Add Monitor</a>
  </div>
  <div class="monitor-list" id="monitor-rows" aria-labelledby="monitors-title"></div>
</section>
