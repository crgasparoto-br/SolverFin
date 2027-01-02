/** First-view decision and expanded filter access are separate, observable requirements. */
export function reportFirstScreenExpression(metricSelector) {
  return `(() => {
    const details = document.querySelector('details.report-progressive-filter-panel');
    const summary = details?.querySelector('summary');
    const context = details?.querySelector('[data-applied-report-filters]')?.textContent || '';
    const form = details?.querySelector('form');
    const chosen = (name) => {
      const control = form?.querySelector('[name="'+name+'"]');
      return control?.selectedOptions ? control.selectedOptions[0]?.textContent.trim() : control?.value;
    };
    const applied = ['start','referenceDate','periods','horizonDays','origin','currency']
      .map(chosen).filter(Boolean);
    const metric = document.querySelector(${JSON.stringify(metricSelector)});
    const box = metric?.getBoundingClientRect();
    const text = metric?.textContent?.trim() || '';
    const contextFits = applied.length >= 3 && applied.every((value) => context.includes(value)) &&
      Boolean(summary && summary.clientWidth > 0 && summary.scrollWidth <= summary.clientWidth + 1);
    const visible = Boolean(box && box.height > 0 && box.top >= 0 && box.bottom <= innerHeight &&
      text && metric.contains(document.elementFromPoint((box.left+box.right)/2, (box.top+box.bottom)/2)));
    return { fits:Boolean(details && !details.open && contextFits && visible), collapsed:Boolean(details && !details.open),
      contextFits, visible, metricText:text, metricBottom:box?.bottom ?? null, viewportHeight:innerHeight };
  })()`;
}

/** An injected layout regression must be detected even when the form stays collapsed. */
export function reportFirstScreenNegativeExpression(metricSelector) {
  const proof = reportFirstScreenExpression(metricSelector);
  return `(() => {
    const baseline = ${proof};
    const metric = document.querySelector(${JSON.stringify(metricSelector)});
    const target = metric?.closest('[data-analysis-layer="summary"]');
    if (!target) return { baseline:false, observed:false, restored:false };
    const spacer = document.createElement('div');
    spacer.style.height = innerHeight + 'px';
    let observed = false;
    try {
      target.before(spacer);
      observed = !${proof}.fits;
    } finally { spacer.remove(); }
    return { baseline:baseline.fits, observed, restored:${proof}.fits };
  })()`;
}
