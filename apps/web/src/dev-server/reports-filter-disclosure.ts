/** Keep applied context visible while the existing SSR form is progressive on mobile. */
export function renderReportFilterDisclosureRuntime(): string {
  return `<script>
    (() => {
      const details = document.querySelector('details.report-progressive-filter-panel');
      const form = details?.querySelector('form.report-filters');
      const context = details?.querySelector('[data-applied-report-filters]');
      const ready = document.querySelector('[data-report-state]')?.dataset.reportState === 'ready';
      if (!(details instanceof HTMLDetailsElement) || !form || !context || !ready) return;
      const chosen = (name) => {
        const control = form.querySelector('[name="' + name + '"]');
        if (control instanceof HTMLSelectElement) return control.selectedOptions[0]?.textContent?.trim() || '';
        return control instanceof HTMLInputElement ? control.value : '';
      };
      const interval = form.querySelector('.interval-switcher [aria-current="page"]')?.textContent?.trim();
      const start = chosen('start') || chosen('referenceDate');
      const count = chosen('periods');
      const values = [interval, start, count ? count + ' períodos' : chosen('horizonDays'), chosen('origin'), chosen('currency')];
      context.textContent = 'Aplicados: ' + values.filter(Boolean).join(' · ');
      const compact = window.matchMedia('(max-width: 760px)');
      const sync = () => { details.open = !compact.matches; };
      sync();
      compact.addEventListener('change', sync);
    })();
  </script>`;
}
