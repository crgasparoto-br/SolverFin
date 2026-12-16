import { renderDashboardPage } from "../../apps/web/dist/dev-server/dashboard-page.js";

export async function renderScenario(variant) {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const path = new URL(String(input)).pathname;
    if (path === "/api/financial-summary") {
      if (variant === "error")
        return response({ error: { message: "Falha controlada no resumo financeiro" } }, 503);
      const blocks = [currencyBlock("BRL", variant)];
      if (variant.startsWith("multi-currency")) blocks.push(currencyBlock("USD", variant));
      return response({
        currencyBlocks: blocks,
        recentItems: [
          {
            description:
              variant === "long-content"
                ? "QA " + "Descrição extensa de compromisso financeiro ".repeat(8)
                : "Compra no mercado",
            kind: "expense",
            amountMinor: 2500,
            currency: "BRL",
            occurredOn: "2026-07-12",
            status: "posted",
          },
          {
            description: "Salário",
            kind: "income",
            amountMinor: 25000,
            currency: "BRL",
            occurredOn: "2026-07-01",
            status: "posted",
          },
        ],
      });
    }
    if (path === "/api/cash-flow-projection") {
      const currencies = variant.startsWith("multi-currency") ? ["BRL", "USD"] : ["BRL"];
      return response({
        referenceDate: "2026-07-01",
        horizonDays: 30,
        from: "2026-07-02",
        to: "2026-07-31",
        currencyBlocks: currencies.map((currency) => ({
          currency,
          closingBalanceMinor: 10200,
          points: Array.from({ length: 30 }, (_, index) => ({
            date: "2026-07-" + String(index + 2).padStart(2, "0"),
            closingBalanceMinor: 17000 - index * 240 + (index % 5) * 140,
          })),
        })),
        freeToSpend: {
          referenceDate: "2026-07-01",
          horizonDays: 30,
          currencyBlocks: currencies.map((currency) => ({
            currency,
            status: "available",
            minimumProjectedBalanceMinor: 9800,
            minimumBalanceOn: "2026-07-25",
            freeToSpendMinor: 9000,
            projectedDeficitMinor: 0,
          })),
        },
      });
    }
    if (path === "/api/dashboard-overview") {
      if (variant === "partial") {
        return response({ error: { message: "Complemento temporariamente indisponível" } }, 503);
      }
      const currencies = variant.startsWith("multi-currency") ? ["BRL", "USD"] : ["BRL"];
      return response({
        referenceDate: "2026-07-01",
        purchaseToday: "2026-07-01",
        purchaseOn: "2026-07-01",
        periodStartOn: "2026-07-01",
        periodEndOn: "2026-07-31",
        accountBalances: currencies.flatMap((currency) => [
          {
            id: "visual-cash-" + currency,
            name:
              variant === "long-content"
                ? "Conta corrente com nome muito longo ".repeat(4)
                : "Conta Principal " + currency,
            kind: "checking",
            currency,
            balanceMinor: 123450,
          },
          {
            id: "visual-reserve-" + currency,
            name: "Reserva " + currency,
            kind: "investment",
            currency,
            balanceMinor: 150000,
          },
        ]),
        cardSpending: currencies.flatMap((currency) => [
          {
            id: "card-a-" + currency,
            name: "Cartão Principal " + currency,
            currency,
            spentMinor: 78000,
          },
          {
            id: "card-b-" + currency,
            name: "Cartão Reserva " + currency,
            currency,
            spentMinor: 24000,
          },
        ]),
        cardSpendingTotals: currencies.map((currency) => ({
          currency,
          amountMinor: 102000,
          count: 2,
        })),
        cardAdvice: [
          {
            id: "card-a-BRL",
            name: "Cartão Principal BRL",
            currency: "BRL",
            closingOn: "2026-07-18",
            dueOn: "2026-08-18",
            daysUntilPayment: 48,
            recommended: true,
          },
          {
            id: "card-b-BRL",
            name: "Cartão Reserva BRL",
            currency: "BRL",
            closingOn: "2026-07-10",
            dueOn: "2026-08-10",
            daysUntilPayment: 40,
            recommended: false,
          },
          ...(variant === "multi-currency"
            ? [
                {
                  id: "card-tie-BRL",
                  name: "Cartão Empate BRL",
                  currency: "BRL",
                  closingOn: "2026-07-20",
                  dueOn: "2026-08-18",
                  daysUntilPayment: 48,
                  recommended: true,
                },
                {
                  id: "card-a-USD",
                  name: "Cartão Principal USD",
                  currency: "USD",
                  closingOn: "2026-07-20",
                  dueOn: "2026-08-18",
                  daysUntilPayment: 48,
                  recommended: true,
                },
              ]
            : []),
        ],
        payables: currencies.flatMap((currency) => [
          {
            id: "payable-" + currency,
            source: "transaction",
            status: "planned",
            description: "Conta de energia " + currency,
            currency,
            dueOn: "2026-07-04",
            amountMinor: 12000,
            overdue: false,
            accountId: "visual-cash-" + currency,
          },
          {
            id: "invoice-" + currency,
            source: "invoice",
            status: "closed",
            description: "Fatura cartão " + currency,
            currency,
            dueOn: "2026-07-18",
            amountMinor: 34000,
            overdue: false,
            cardId: "card-a-" + currency,
          },
        ]),
        payableTotals: currencies.map((currency) => ({
          currency,
          amountMinor: 46000,
          overdueMinor: 0,
          count: 2,
        })),
        categoryExpenses: currencies.flatMap((currency) =>
          ["Alimentação", "Moradia", "Transporte", "Saúde"].map((category, index) => ({
            currency,
            category,
            amountMinor: [36000, 23000, 11000, 6500][index],
          })),
        ),
        monthlyTrend: currencies.flatMap((currency) =>
          ["2026-02", "2026-03", "2026-04", "2026-05", "2026-06", "2026-07"].map(
            (month, index) => ({
              currency,
              month,
              incomeMinor: 120000 + index * 11500,
              expensesMinor: 80000 + (index % 3) * 8500,
            }),
          ),
        ),
      });
    }
    if (path === "/api/bank-message-inbox") {
      return variant === "partial" || variant === "multi-currency-partial"
        ? response({ error: { message: "Serviço temporariamente indisponível" } }, 503)
        : response({ messages: [] });
    }
    if (path === "/api/invoices") return response({ invoices: [] });
    if (path === "/api/financial-insights")
      return response({ state: "active", total: 0, offset: 0, limit: 2, items: [] });
    return response({ error: { message: "Fonte opcional indisponível" } }, 503);
  };
  try {
    const html = await renderDashboardPage("issue-724-visual-" + variant);
    if (!html.includes("<!doctype html>"))
      throw new Error("Renderer returned an incomplete document");
    return html;
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function currencyBlock(currency, variant) {
  return {
    currency,
    availableBalanceMinor: currency === "USD" ? 420050 : 123450,
    incomeMinor: 25000,
    expensesMinor: 10000,
    netVariationMinor: 15000,
    plannedCommitmentsMinor: 5000,
    accounts: [
      {
        id: "visual-" + currency.toLowerCase(),
        name:
          variant === "long-content"
            ? "Conta com nome extenso " + "para testar reflow e detalhes ".repeat(7)
            : "Conta de teste " + currency,
        status: "active",
      },
    ],
  };
}
function response(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}
