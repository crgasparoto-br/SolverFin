import { renderMoney } from "../design-system/money.js";
import { renderAlert, renderSummaryGrid, renderText } from "../design-system/primitives.js";

export interface AnalysisSummaryItem {
  label: string;
  primaryHtml: string;
  secondaryHtml?: string;
  emphasis?: boolean;
  tone?: "positive" | "negative" | "neutral" | "attention" | "information";
}

export interface ReportAnalysisBlockProps {
  id: string;
  currency: string;
  periodCount: number;
  summaryItems: readonly AnalysisSummaryItem[];
  summaryWrapperClassName?: string;
  summaryItemClassName?: string;
  visualizationTitle: string;
  visualizationHtml: string;
  highlightsHtml: string;
  detailTitle: string;
  detailHtml: string;
}

export type ReportAnalysisState = "loading" | "empty" | "filter-error" | "api-error";

export interface ReportAnalysisStateBlockProps {
  id: string;
  state: ReportAnalysisState;
  title: string;
  description: string;
  detailTitle?: string;
  detailHtml?: string;
}

export interface TrendPoint {
  label: string;
  accessibleLabel: string;
  amountMinor: number;
  currency: string;
}

interface AnalysisSummaryGridOptions {
  wrapperClassName?: string | undefined;
  itemClassName?: string | undefined;
}

export function renderReportAnalysisBlock(props: ReportAnalysisBlockProps): string {
  const periodLabel = `${props.periodCount} período${props.periodCount === 1 ? "" : "s"}`;
  return `<section class="report-analysis-block" data-report-analysis="a5" data-currency="${renderText(props.currency)}" aria-labelledby="${renderText(props.id)}">
    <section class="report-analysis-layer" data-analysis-layer="summary" aria-label="Resumo em ${renderText(props.currency)}">
      <div class="report-layer-topline"><div class="report-layer-heading"><p class="eyebrow">Resumo</p><h2 id="${renderText(props.id)}">Leitura do período - ${renderText(props.currency)}</h2></div><span class="report-period-count">${renderText(periodLabel)}</span></div>
      ${renderAnalysisSummaryGrid(props.summaryItems, {
        wrapperClassName: props.summaryWrapperClassName,
        itemClassName: props.summaryItemClassName,
      })}
    </section>
    <section class="report-analysis-layer" data-analysis-layer="visualization" aria-label="Visualização em ${renderText(props.currency)}">
      <div class="report-layer-heading"><p class="eyebrow">Visualização</p><h3>${renderText(props.visualizationTitle)} - ${renderText(props.currency)}</h3></div>
      ${props.visualizationHtml}
    </section>
    <section class="report-analysis-layer" data-analysis-layer="highlights" aria-label="Destaques em ${renderText(props.currency)}">
      <div class="report-layer-heading"><p class="eyebrow">Destaques</p><h3>Pontos para revisar - ${renderText(props.currency)}</h3></div>
      ${props.highlightsHtml}
    </section>
    <section class="report-analysis-layer report-detail-layer" data-analysis-layer="detail" aria-label="Detalhe em ${renderText(props.currency)}">
      <div class="report-layer-heading"><p class="eyebrow">Detalhe</p><h3>${renderText(props.detailTitle)} - ${renderText(props.currency)}</h3></div>
      ${props.detailHtml}
    </section>
  </section>`;
}

export function renderReportAnalysisStateBlock(props: ReportAnalysisStateBlockProps): string {
  const copy = reportStateCopy(props.state);
  const alertTone =
    props.state === "empty" || props.state === "loading" ? "information" : "attention";
  const detailHtml = props.detailHtml ?? `<p class="state-note">${renderText(copy.detail)}</p>`;
  return `<section class="report-analysis-block report-analysis-state" data-report-analysis="a5" data-report-state="${renderText(props.state)}" aria-labelledby="${renderText(props.id)}" aria-live="polite">
    <section class="report-analysis-layer" data-analysis-layer="summary" aria-label="Resumo">
      <div class="report-layer-heading"><p class="eyebrow">Resumo</p><h2 id="${renderText(props.id)}">${renderText(props.title)}</h2></div>
      ${renderAlert({
        tone: alertTone,
        title: props.title,
        description: props.description,
      })}
    </section>
    <section class="report-analysis-layer" data-analysis-layer="visualization" aria-label="Visualização">
      <div class="report-layer-heading"><p class="eyebrow">Visualização</p><h3>${renderText(copy.visualizationTitle)}</h3></div>
      <p class="state-note">${renderText(copy.visualization)}</p>
    </section>
    <section class="report-analysis-layer" data-analysis-layer="highlights" aria-label="Destaques">
      <div class="report-layer-heading"><p class="eyebrow">Destaques</p><h3>${renderText(copy.highlightsTitle)}</h3></div>
      <p class="state-note">${renderText(copy.highlights)}</p>
    </section>
    <section class="report-analysis-layer report-detail-layer" data-analysis-layer="detail" aria-label="Detalhe">
      <div class="report-layer-heading"><p class="eyebrow">Detalhe</p><h3>${renderText(props.detailTitle ?? copy.detailTitle)}</h3></div>
      ${detailHtml}
    </section>
  </section>`;
}

function reportStateCopy(state: ReportAnalysisState): {
  visualizationTitle: string;
  visualization: string;
  highlightsTitle: string;
  highlights: string;
  detailTitle: string;
  detail: string;
} {
  if (state === "loading") {
    return {
      visualizationTitle: "Preparando a visualização",
      visualization:
        "A visualização será exibida assim que os dados do recorte estiverem disponíveis.",
      highlightsTitle: "Preparando os destaques",
      highlights:
        "Os destaques serão calculados sem misturar moedas quando o carregamento terminar.",
      detailTitle: "Preparando o detalhe",
      detail: "O detalhamento permanecerá neste mesmo contexto após o carregamento.",
    };
  }
  if (state === "empty") {
    return {
      visualizationTitle: "Sem dados para visualizar",
      visualization:
        "Não há pontos no recorte atual; ajuste os filtros para comparar outro período.",
      highlightsTitle: "Sem destaques no recorte",
      highlights: "Não há variações ou concentrações a destacar enquanto o recorte estiver vazio.",
      detailTitle: "Sem registros detalhados",
      detail: "Nenhum registro atende aos filtros aplicados.",
    };
  }
  return {
    visualizationTitle: "Visualização indisponível",
    visualization:
      "A visualização permanece neste contexto e será recomposta após corrigir o erro.",
    highlightsTitle: "Destaques indisponíveis",
    highlights: "Os destaques não são calculados com dados incompletos ou filtros inválidos.",
    detailTitle: "Detalhe indisponível",
    detail: "O detalhe será exibido neste mesmo fluxo quando o relatório puder ser processado.",
  };
}

export function renderAnalysisSummaryGrid(
  items: readonly AnalysisSummaryItem[],
  options: AnalysisSummaryGridOptions = {},
): string {
  const itemClassName = options.itemClassName
    ? `report-summary-metric ${options.itemClassName}`
    : "report-summary-metric";
  const childrenHtml = items
    .map((item) => {
      const secondary = item.secondaryHtml
        ? `<div class="report-summary-secondary">${item.secondaryHtml}</div>`
        : "";
      return `<article class="${renderText(itemClassName)}" data-tone="${item.tone ?? "neutral"}"${item.emphasis ? ' data-emphasis="true"' : ""}><span>${renderText(item.label)}</span><strong>${item.primaryHtml}</strong>${secondary}</article>`;
    })
    .join("");

  if (options.wrapperClassName) {
    return `<div class="sf-summary-grid ${renderText(options.wrapperClassName)}">${childrenHtml}</div>`;
  }
  return renderSummaryGrid({ childrenHtml });
}

export function renderResultTrend(
  points: readonly TrendPoint[],
  ariaLabel = "Resultado por período",
  layout: "scroll" | "grid" = "scroll",
): string {
  const maxAbsolute = Math.max(1, ...points.map((point) => Math.abs(point.amountMinor)));
  const layoutClass = layout === "grid" ? " report-trend-grid" : "";
  const layoutStyle =
    layout === "grid" ? ` style="--report-trend-columns:${Math.min(points.length || 1, 12)}"` : "";
  const legendHtml =
    layout === "grid"
      ? `<p class="report-visual-legend">Os valores representam o resultado de cada período na moeda indicada. As barras mostram a magnitude relativa; o sinal e o valor identificam ganhos e perdas.</p>`
      : "";
  return `${legendHtml}<ol class="report-trend${layoutClass}" data-trend-layout="${layout}"${layoutStyle} tabindex="0" aria-label="${renderText(ariaLabel)}">${points
    .map((point) => {
      const scale =
        point.amountMinor === 0
          ? 0
          : Math.max(4, Math.round((Math.abs(point.amountMinor) / maxAbsolute) * 100));
      const sign =
        point.amountMinor < 0 ? "negative" : point.amountMinor > 0 ? "positive" : "neutral";
      return `<li class="report-trend-point" data-sign="${sign}"><div class="report-trend-copy"><span aria-hidden="true">${renderText(point.label)}</span><span class="sr-only">${renderText(point.accessibleLabel)}</span><strong>${renderMoney({ amountMinor: point.amountMinor, currency: point.currency })}</strong></div><div class="report-trend-track" aria-hidden="true"><span class="report-trend-bar" style="--report-trend-size:${scale}%"></span></div></li>`;
    })
    .join("")}</ol>`;
}

export function renderAnalysisHighlights(input: {
  currency: string;
  best?: { label: string; amountMinor: number } | undefined;
  lowest?: { label: string; amountMinor: number } | undefined;
  negativePeriodCount: number;
}): string {
  const items = [
    input.best
      ? `<article class="report-highlight"><span>Melhor resultado</span><strong>${renderText(input.best.label)}</strong>${renderMoney({ amountMinor: input.best.amountMinor, currency: input.currency })}</article>`
      : "",
    input.lowest
      ? `<article class="report-highlight"><span>Menor resultado</span><strong>${renderText(input.lowest.label)}</strong>${renderMoney({ amountMinor: input.lowest.amountMinor, currency: input.currency })}</article>`
      : "",
  ].join("");
  const negativeAlert =
    input.negativePeriodCount > 0
      ? renderAlert({
          tone: "attention",
          title: `${input.negativePeriodCount} período${input.negativePeriodCount === 1 ? "" : "s"} com resultado negativo`,
          description:
            "Revise a evolução e o detalhe por categoria antes de decidir qualquer ajuste.",
        })
      : renderAlert({
          tone: "positive",
          title: "Nenhum período com resultado negativo",
          description:
            "Use a matriz detalhada para entender quais categorias sustentam o resultado.",
        });

  return `<div class="report-highlights-grid">${items}${negativeAlert}</div>`;
}
