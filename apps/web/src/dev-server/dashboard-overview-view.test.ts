import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { renderProjectionChart } from "./dashboard-cashflow-chart.js";
import { renderDashboardOverview, type DashboardOverview } from "./dashboard-overview-view.js";

const example: DashboardOverview = {
  referenceDate: "2026-11-19",
  purchaseToday: "2026-11-19",
  purchaseOn: "2026-11-19",
  periodStartOn: "2026-11-01",
  periodEndOn: "2026-11-30",
  accountBalances: [
    {
      id: "conta-1",
      name: "Conta corrente",
      kind: "checking",
      currency: "BRL",
      balanceMinor: 10000,
    },
    { id: "conta-2", name: "Reserva", kind: "investment", currency: "USD", balanceMinor: 2500 },
  ],
  cardSpending: [{ id: "cartao-1", name: "Principal", currency: "BRL", spentMinor: 5000 }],
  cardAdvice: [
    {
      id: "cartao-1",
      name: "Principal",
      currency: "BRL",
      closingOn: "2026-12-13",
      dueOn: "2026-12-18",
      daysUntilPayment: 29,
      recommended: true,
    },
  ],
  payables: [
    {
      id: "pagamento-1",
      source: "transaction",
      status: "planned",
      accountId: "conta-1",
      description: "Luz",
      currency: "BRL",
      dueOn: "2026-11-20",
      amountMinor: 2500,
      overdue: false,
    },
    {
      id: "invoice-1",
      source: "invoice",
      status: "overdue",
      cardId: "cartao-1",
      description: "Fatura cartão",
      currency: "BRL",
      dueOn: "2026-11-10",
      amountMinor: 8000,
      overdue: true,
    },
  ],
  payableTotals: [{ currency: "BRL", amountMinor: 10500, overdueMinor: 8000, count: 2 }],
  categoryExpenses: [{ currency: "BRL", category: "Mercado", amountMinor: 5000 }],
  monthlyTrend: [{ currency: "BRL", month: "2026-11", incomeMinor: 12000, expensesMinor: 5000 }],
};

describe("dashboard operational widgets", () => {
  it("renders ranking, payables, account classification and distinct currency amounts", () => {
    const html = renderDashboardOverview(example);
    assert.match(html, /Melhor cartão para comprar hoje/);
    assert.match(html, /29 <small>dias até o vencimento/);
    assert.match(html, /Fecha 13\/12\/2026/);
    assert.match(html, /Simular data da compra/);
    assert.match(html, /Em aberto · BRL \(2\)/);
    assert.match(html, /Vencido/);
    assert.match(html, /data-status="planned">Situação: Planejado/);
    assert.match(html, /data-status="overdue">Situação: Em atraso/);
    assert.match(html, /Conta corrente/);
    assert.match(html, /Investimento/);
    assert.match(html, /Gastos por cartão/);
    assert.match(html, /Mercado/);
    assert.match(html, /Evolução financeira/);
    assert.equal((html.match(/class="dashboard-operations-grid"/g) ?? []).length, 3);
    assert.match(html, /data-layout="approved-mockup"/);
    const checkOrder = [
      'id="dashboard-payables"',
      'id="dashboard-accounts"',
      'id="dashboard-credit-cards"',
      'id="dashboard-best-card"',
      'id="dashboard-categories"',
      'id="dashboard-evolution"',
    ].map((marker) => html.indexOf(marker));
    assert.ok(checkOrder.every((x, i) => x >= 0 && (i === 0 || x > checkOrder[i - 1]!)));
    assert.match(html, /class="dashboard-card-spend-bars"/);
    assert.match(html, /class="dashboard-trend-columns"/);
    assert.match(html, /USD/);
    assert.ok(html.includes('href="/cartoes?cardId=cartao-1&amp;invoiceId=invoice-1"'));
    assert.ok(html.includes('href="/lancamentos?month=2026-11&amp;accountId=conta-1"'));
    assert.doesNotMatch(html, /pagar-receber/);
  });

  it("isolates empty category and trend series without hiding other dashboard widgets", () => {
    const noCategories = renderDashboardOverview({ ...example, categoryExpenses: [] });
    assert.match(noCategories, /Ainda não existem despesas realizadas no mês/);
    assert.doesNotMatch(noCategories, /class="dashboard-bar-list"/);
    assert.match(noCategories, /class="dashboard-trend-columns"/);
    assert.match(noCategories, /Conta corrente/);

    const noTrend = renderDashboardOverview({ ...example, monthlyTrend: [] });
    assert.match(noTrend, /Histórico insuficiente para evolução financeira/);
    assert.doesNotMatch(noTrend, /class="dashboard-trend-columns"/);
    assert.match(noTrend, /class="dashboard-bar-list"/);
    assert.match(noTrend, /Mercado/);
    assert.match(noTrend, /Conta corrente/);
  });

  it("scales category and monthly charts separately for each currency", () => {
    const html = renderDashboardOverview({
      ...example,
      categoryExpenses: [
        { currency: "BRL", category: "Mercado BRL", amountMinor: 10000 },
        { currency: "BRL", category: "Casa BRL", amountMinor: 5000 },
        { currency: "USD", category: "Mercado USD", amountMinor: 1000 },
        { currency: "USD", category: "Casa USD", amountMinor: 500 },
      ],
      monthlyTrend: [
        { currency: "BRL", month: "2026-11", incomeMinor: 10000, expensesMinor: 5000 },
        { currency: "USD", month: "2026-11", incomeMinor: 1000, expensesMinor: 500 },
      ],
    });
    const categories = [
      ...html.matchAll(
        /role="img" aria-label="((?:Mercado|Casa) (?:BRL|USD)): [^"]+">\s*<span style="width:([\d.]+)%"/g,
      ),
    ];
    assert.deepEqual(
      categories.map((match) => [match[1], match[2]]),
      [
        ["Mercado BRL", "100.0"],
        ["Casa BRL", "50.0"],
        ["Mercado USD", "100.0"],
        ["Casa USD", "50.0"],
      ],
    );
    const trend = [
      ...html.matchAll(
        /aria-label="2026-11 em (BRL|USD): receitas [^"]+">\s*<span class="dashboard-trend-income" style="height:([\d.]+)%"><\/span>\s*<span class="dashboard-trend-expense" style="height:([\d.]+)%"/g,
      ),
    ];
    assert.deepEqual(
      trend.map((match) => [match[1], match[2], match[3]]),
      [
        ["BRL", "100.0", "50.0"],
        ["USD", "100.0", "50.0"],
      ],
    );
  });

  it("renders cash projection only when two dated balance points exist", () => {
    const first = { date: "2026-11-19", balance: { amountMinor: 10000, currency: "BRL" } };
    const last = { date: "2026-11-20", balance: { amountMinor: 5000, currency: "BRL" } };
    for (const points of [[], [first]]) {
      const html = renderProjectionChart(points);
      assert.match(html, /Série diária insuficiente/);
      assert.doesNotMatch(html, /<svg|dashboard-projection-chart/);
    }
    const chart = renderProjectionChart([first, last]);
    assert.match(
      chart,
      /role="img" aria-label="Trajetória de caixa de 19\/11\/2026 até 20\/11\/2026/,
    );
    assert.match(chart, /<polyline points="32\.0,35\.0 688\.0,180\.0"/);
    assert.doesNotMatch(chart, /Série diária insuficiente/);
  });

  it("distinguishes original payable status independently of due date and origin", () => {
    const planned = example.payables[0]!;
    const invoice = example.payables[1]!;
    const html = renderDashboardOverview({
      ...example,
      payables: [
        planned,
        { ...planned, id: "suggested-1", status: "suggested" },
        { ...invoice, id: "open-1", status: "open" },
        { ...invoice, id: "closed-1", status: "closed" },
        invoice,
      ],
    });
    for (const [status, label] of [
      ["planned", "Planejado"],
      ["suggested", "Sugerido"],
      ["open", "Aberta"],
      ["closed", "Fechada"],
      ["overdue", "Em atraso"],
    ]) {
      assert.match(html, new RegExp(`data-status="${status}">Situação: ${label}`));
    }
    assert.equal((html.match(/Situação: /g) ?? []).length, 5);
    assert.ok(html.includes("Vencido"), "overdue flag remains separate from persisted status");
  });

  it("escapes untrusted descriptions and prevents injected HTML", () => {
    const html = renderDashboardOverview({
      ...example,
      accountBalances: [{ ...example.accountBalances[0]!, name: '<img src=x onerror="alert(1)">' }],
      payables: [{ ...example.payables[0]!, description: "<script>alert(1)</script>" }],
    });
    assert.doesNotMatch(html, /<script>alert/);
    assert.doesNotMatch(html, /<img src=x/);
    assert.match(html, /&lt;script&gt;/);
    assert.match(html, /&lt;img src=x/);
  });

  it("shows actionable empty and unavailable states without a phantom winner", () => {
    const empty = renderDashboardOverview({
      ...example,
      cardAdvice: [],
      cardSpending: [],
      payables: [],
      payableTotals: [],
      accountBalances: [],
      categoryExpenses: [],
      monthlyTrend: [],
    });
    assert.match(empty, /Nenhum cartão ativo/);
    assert.doesNotMatch(empty, /Cartão recomendado/);
    assert.match(empty, /Não há contas ou faturas pendentes/);
    const partial = renderDashboardOverview(undefined);
    assert.match(partial, /data-overview="unavailable"/);
    assert.match(partial, /temporariamente indisponíveis/);
  });

  it("labels multiple winners and a future simulation without claiming today", () => {
    const html = renderDashboardOverview({
      ...example,
      purchaseOn: "2026-11-20",
      cardAdvice: [
        example.cardAdvice[0]!,
        { ...example.cardAdvice[0]!, id: "cartao-2", name: "Secundário" },
      ],
    });
    assert.match(html, /Cartões empatados no maior prazo/);
    assert.match(html, /Voltar para hoje/);
    assert.match(html, /na data escolhida/);
  });

  it("preserves the currency filter when returning from a simulated purchase date", () => {
    const simulated = { ...example, purchaseOn: "2026-11-20" };
    const filtered = renderDashboardOverview(simulated, "BRL");
    assert.match(filtered, /name="currency" value="BRL"/);
    assert.match(filtered, /href="\/dashboard\?currency=BRL">Voltar para hoje/);
    assert.doesNotMatch(filtered, /href="\/dashboard">Voltar para hoje/);

    const unfiltered = renderDashboardOverview(simulated);
    assert.match(unfiltered, /href="\/dashboard">Voltar para hoje/);
    assert.doesNotMatch(renderDashboardOverview(example, "BRL"), /Voltar para hoje/);
  });

  it("only reports ties within one currency when winners share a payment term", () => {
    const brl = { ...example.cardAdvice[0]!, name: "BRL Principal", daysUntilPayment: 17 };
    const brlTie = { ...brl, id: "brl-2", name: "BRL Reserva", closingOn: "2026-11-30" };
    const eur = { ...brl, id: "eur-1", name: "EUR Principal", currency: "EUR" };
    const split = renderDashboardOverview({ ...example, cardAdvice: [brl, eur, brlTie] });
    const boxes = [
      ...split.matchAll(/class="dashboard-recommendation" role="status">([\s\S]*?)<\/div>/g),
    ];
    assert.equal(boxes.length, 2);
    assert.match(boxes[0]![1]!, /Cartões empatados no maior prazo · BRL/);
    assert.match(boxes[0]![1]!, /BRL Principal, BRL Reserva/);
    assert.doesNotMatch(boxes[0]![1]!, /EUR Principal|Fecha/);
    assert.match(boxes[0]![1]!, /Veja as datas de cada cartão no ranking/);
    assert.match(boxes[1]![1]!, /Cartão recomendado · EUR/);
    assert.match(boxes[1]![1]!, /EUR Principal/);
    assert.match(boxes[1]![1]!, /Fecha /);
    assert.doesNotMatch(boxes[1]![1]!, /empatados|BRL Reserva/);

    const filtered = renderDashboardOverview({ ...example, cardAdvice: [eur] }, "EUR");
    assert.equal((filtered.match(/class="dashboard-recommendation"/g) ?? []).length, 1);
    assert.match(filtered, /name="currency" value="EUR"/);
    assert.doesNotMatch(filtered, /BRL Principal|empatados/);
  });
});
