import { formatDateOnly } from "@solverfin/shared";

import { renderMoney } from "../design-system/money.js";
import { renderButton } from "../design-system/primitives.js";
import { apiGet } from "./api.js";
import { renderResultTrend } from "./reports-analysis-archetype.js";
import {
  escapeReportHtml as escapeHtml,
  parseReportCurrencyFilter,
  renderReportExportActions,
  renderReportCurrencyOptions,
  selectReportCurrencyBlocks,
  renderReportHeading as renderHeading,
  renderReportState as renderState,
  renderReportsShell as renderShell,
  renderReportViewNavigation as renderViewNavigation,
} from "./reports-route-page-shared.js";

interface CashFlowProjectionMovement {
  commitmentId: string;
  effectId: string;
  description: string;
  source: {
    kind: "transaction" | "invoice" | "recurrence_projection" | "payable_receivable";
    id: string;
  };
  amountMinor: number;
  currency: string;
  accountId?: string;
  cardId?: string;
}
interface CashFlowProjectionPoint {
  date: string;
  netMovementMinor: number;
  closingBalanceMinor: number;
  movements: CashFlowProjectionMovement[];
}
interface CashFlowProjectionCurrencyBlock {
  currency: string;
  openingBalanceMinor: number;
  closingBalanceMinor: number;
  points: CashFlowProjectionPoint[];
}
export interface CashFlowProjection {
  referenceDate: string;
  horizonDays: 30 | 60 | 90;
  from: string;
  to: string;
  currencyBlocks: CashFlowProjectionCurrencyBlock[];
}
interface CashFlowFilters {
  referenceDate: string;
  horizonDays: 30 | 60 | 90;
  profileId?: string;
  currency?: string;
}

export async function renderCashFlowProjectionView(
  token: string,
  url: URL,
  referenceDate: Date,
): Promise<string> {
  const draftReferenceDate =
    url.searchParams.get("referenceDate") ?? referenceDate.toISOString().slice(0, 10);
  const draftHorizon = url.searchParams.get("horizonDays") ?? "30";
  const profileId = url.searchParams.get("profileId") ?? undefined;
  const draftCurrency = url.searchParams.get("currency");
  const heading = renderHeading(
    "Projeção de caixa",
    "Acompanhe o saldo projetado dia a dia, sempre separado por moeda.",
  );
  const navigation = renderViewNavigation("cash-flow", profileId);

  let filters: CashFlowFilters;
  try {
    const requestedCurrency = parseReportCurrencyFilter(draftCurrency);
    filters = {
      referenceDate: parseReferenceDate(draftReferenceDate),
      horizonDays: parseHorizon(draftHorizon),
      ...(profileId ? { profileId } : {}),
      ...(requestedCurrency ? { currency: requestedCurrency } : {}),
    };
  } catch (error) {
    return renderShell(
      heading +
        navigation +
        renderFilters(draftReferenceDate, draftHorizon, profileId, draftCurrency ?? "all") +
        renderState(
          "filter-error",
          "Revise os filtros",
          error instanceof Error ? error.message : "Os filtros informados são inválidos.",
        ),
    );
  }

  const result = await apiGet<CashFlowProjection>(token, buildApiPath(filters));
  if (!result.ok) {
    return renderShell(
      heading +
        navigation +
        renderFilters(
          filters.referenceDate,
          String(filters.horizonDays),
          filters.profileId,
          filters.currency,
        ) +
        renderState(
          "api-error",
          "Não foi possível carregar a projeção",
          `${result.error} Tente novamente antes de tomar uma decisão financeira.`,
          `${url.pathname}${url.search}`,
        ),
    );
  }

  const projection = result.data;
  const selection = selectReportCurrencyBlocks(projection.currencyBlocks, filters.currency);
  const form = renderFilters(
    filters.referenceDate,
    String(filters.horizonDays),
    filters.profileId,
    selection.currency,
    projection.currencyBlocks.map((block) => block.currency),
  );
  const exportLinks = renderReportExportActions(
    "cash-flow",
    new URLSearchParams({
      referenceDate: filters.referenceDate,
      horizonDays: String(filters.horizonDays),
      currency: selection.currency,
      ...(filters.profileId ? { profileId: filters.profileId } : {}),
    }),
  );
  if (projection.currencyBlocks.length === 0) {
    return renderShell(
      heading +
        navigation +
        form +
        exportLinks +
        renderState(
          "empty",
          "Nenhuma posição financeira disponível",
          "Cadastre uma conta ou compromisso para iniciar a projeção deste perfil.",
        ),
    );
  }

  if (selection.visible.length === 0) {
    return renderShell(
      heading +
        navigation +
        form +
        exportLinks +
        renderState(
          "empty",
          `Nenhuma posição financeira em ${selection.currency}`,
          "Selecione outra moeda ou Todas as moedas para comparar as projeções.",
        ),
    );
  }
  return renderShell(
    heading +
      navigation +
      form +
      exportLinks +
      `<div data-report-state="ready" class="cash-flow-report-list">${selection.visible
        .map((block) => renderCurrencyBlock(projection, block))
        .join("")}</div>`,
  );
}

function renderFilters(
  referenceDate: string,
  horizonDays: string,
  profileId?: string,
  currency = "all",
  availableCurrencies: readonly string[] = [],
): string {
  return `
    <details open class="panel report-filter-panel report-progressive-filter-panel"><summary class="report-filter-summary"><strong>Ajustar filtros</strong><span data-applied-report-filters></span></summary>
      <form class="report-filters cash-flow-filters" method="get" action="/relatorios">
        <input type="hidden" name="view" value="cash-flow">
        ${profileId ? `<input type="hidden" name="profileId" value="${escapeHtml(profileId)}">` : ""}
        <label>Data de referência
          <input type="date" name="referenceDate" value="${escapeHtml(referenceDate)}" required>
        </label>
        <label>Horizonte
          <select name="horizonDays">
            ${[30, 60, 90]
              .map(
                (days) =>
                  `<option value="${days}"${String(days) === horizonDays ? " selected" : ""}>${days} dias</option>`,
              )
              .join("")}
          </select>
        </label>
        <label for="cash-flow-currency">Moeda
          <select id="cash-flow-currency" name="currency">${renderReportCurrencyOptions(currency, availableCurrencies)}</select>
        </label>
        ${renderButton({ label: "Atualizar projeção", type: "submit", className: "report-apply-button" })}
      </form>
      <p class="filter-hint">A data de referência compõe o saldo inicial; a série começa no dia seguinte.</p>
    </details>
  `;
}

function renderCurrencyBlock(
  projection: CashFlowProjection,
  block: CashFlowProjectionCurrencyBlock,
): string {
  const key = escapeHtml(block.currency.toLowerCase());
  return `
    <section class="report-analysis-block cash-flow-block" id="cash-flow-${key}" aria-labelledby="cash-flow-title-${key}">
      <section class="report-analysis-layer" data-analysis-layer="summary" aria-label="Resumo projetado em ${escapeHtml(block.currency)}">
        <div class="report-layer-topline"><div class="report-layer-heading"><p class="eyebrow">Resumo</p><h2 id="cash-flow-title-${key}">Posição de caixa - ${escapeHtml(block.currency)}</h2></div><span class="report-period-count">Referência: ${escapeHtml(formatDateOnly(projection.referenceDate))}</span></div>
        <p class="report-visual-legend">${projection.horizonDays} dias, de ${escapeHtml(formatDateOnly(projection.from))} a ${escapeHtml(formatDateOnly(projection.to))}.</p>
        <div class="cash-flow-summary-grid">
        <article class="report-summary-metric" data-tone="information">
          <span>Saldo inicial</span>
          <strong>${renderMoney({ amountMinor: block.openingBalanceMinor, currency: block.currency })}</strong>
        </article>
        <article class="report-summary-metric" data-tone="information">
          <span>Saldo no fim do horizonte</span>
          <strong>${renderMoney({ amountMinor: block.closingBalanceMinor, currency: block.currency })}</strong>
        </article>
        </div>
      </section>
      <section class="report-analysis-layer" data-analysis-layer="visualization" aria-label="Visualização em ${escapeHtml(block.currency)}">
        <div class="report-layer-heading"><p class="eyebrow">Visualização</p><h3>Evolução do saldo projetado - ${escapeHtml(block.currency)}</h3></div>
        <p class="report-visual-legend">Amostra de saldos diários. As barras representam a magnitude relativa; a tabela seguinte preserva todos os dias e movimentos.</p>
        ${renderCashFlowTrend(block)}
      </section>
      <div class="report-analysis-layer report-detail-layer" data-analysis-layer="detail" aria-label="Detalhe em ${escapeHtml(block.currency)}">
        <div class="report-layer-heading">
          <p class="eyebrow">Detalhe diário</p>
          <h3>Série contínua - ${escapeHtml(block.currency)}</h3>
          <p class="muted">Dias sem movimento repetem o saldo anterior. Os valores abaixo vêm prontos do cálculo canônico.</p>
        </div>
        <div class="evolution-table-scroll" tabindex="0" aria-label="Projeção diária em ${escapeHtml(block.currency)}">
          <table class="cash-flow-table">
            <caption class="sr-only">Projeção diária completa em ${escapeHtml(block.currency)}, com movimento líquido, saldo e evidências</caption>
            <colgroup><col class="cash-flow-col-date" /><col class="cash-flow-col-movement" /><col class="cash-flow-col-balance" /><col class="cash-flow-col-evidence" /></colgroup>
            <thead><tr><th scope="col">Data</th><th scope="col">Movimento líquido</th><th scope="col">Saldo projetado</th><th scope="col">Evidências</th></tr></thead>
            <tbody>${block.points.map((point) => renderPoint(point, block.currency)).join("")}</tbody>
          </table>
        </div>
      </div>
    </section>
  `;
}

function renderCashFlowTrend(block: CashFlowProjectionCurrencyBlock): string {
  const step = Math.max(1, Math.ceil(block.points.length / 7));
  const snapshots = block.points.filter(
    (_, index) => index % step === 0 || index === block.points.length - 1,
  );
  return renderResultTrend(
    snapshots.map((point) => ({
      label: formatDateOnly(point.date),
      accessibleLabel: formatDateOnly(point.date),
      amountMinor: point.closingBalanceMinor,
      currency: block.currency,
    })),
    `Saldo projetado em ${block.currency} por data selecionada`,
  );
}

function renderPoint(point: CashFlowProjectionPoint, currency: string): string {
  return `
    <tr class="cash-flow-day-row" data-movement-count="${point.movements.length}">
      <th scope="row"><time datetime="${escapeHtml(point.date)}">${escapeHtml(formatDateOnly(point.date))}</time></th>
      <td>${renderMoney({ amountMinor: point.netMovementMinor, currency })}</td>
      <td><strong>${renderMoney({ amountMinor: point.closingBalanceMinor, currency })}</strong></td>
      <td class="cash-flow-evidence-cell">${renderEvidence(point.movements, currency)}</td>
    </tr>
  `;
}

function renderEvidence(
  movements: readonly CashFlowProjectionMovement[],
  currency: string,
): string {
  if (movements.length === 0) return '<span class="muted">Sem movimento</span>';
  return movements
    .map((movement) => {
      const href = evidenceHref(movement, currency);
      return `<div class="cash-flow-evidence" data-commitment-id="${escapeHtml(movement.commitmentId)}"><span class="cash-flow-evidence-main"><strong>${escapeHtml(movement.description)}</strong><small>${sourceLabel(movement.source.kind)}</small></span>${
        href ? `<a class="text-link" href="${escapeHtml(href)}">Ver origem</a>` : ""
      }</div>`;
    })
    .join("");
}

function evidenceHref(movement: CashFlowProjectionMovement, currency: string): string | undefined {
  if (movement.source.kind === "invoice" || movement.cardId) return "/cartoes";
  if (!movement.accountId) return undefined;
  const query = new URLSearchParams({
    currency,
    accountId: movement.accountId,
    evidence: "planned",
  });
  return `/lancamentos?${query.toString()}`;
}
function sourceLabel(kind: CashFlowProjectionMovement["source"]["kind"]): string {
  switch (kind) {
    case "invoice":
      return "Fatura prevista";
    case "recurrence_projection":
      return "Recorrência prevista";
    case "payable_receivable":
      return "Compromisso financeiro";
    case "transaction":
      return "Lançamento planejado";
  }
}
function buildApiPath(filters: CashFlowFilters): string {
  const query = new URLSearchParams({
    referenceDate: filters.referenceDate,
    horizonDays: String(filters.horizonDays),
  });
  if (filters.profileId) query.set("profileId", filters.profileId);
  return `/api/cash-flow-projection?${query.toString()}`;
}
function parseReferenceDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Informe uma data de referência válida.");
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new Error("Informe uma data de referência válida.");
  }
  return value;
}
function parseHorizon(value: string): 30 | 60 | 90 {
  const parsed = Number(value);
  if (parsed !== 30 && parsed !== 60 && parsed !== 90) {
    throw new Error("Escolha um horizonte de 30, 60 ou 90 dias.");
  }
  return parsed;
}

export {
  buildApiPath as buildCashFlowApiPath,
  parseReferenceDate as parseCashFlowReferenceDate,
  parseHorizon as parseCashFlowHorizon,
};
