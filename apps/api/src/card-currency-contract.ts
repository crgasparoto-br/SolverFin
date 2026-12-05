import type { TenantContext } from "@solverfin/domain";

import { query } from "./db.js";
import { getAccountForContext } from "./repositories/accounts.js";

export type CardCurrencyContractErrorCode =
  | "CARD_CURRENCY_REQUIRED"
  | "CARD_CURRENCY_INVALID"
  | "CARD_CURRENCY_PAYMENT_ACCOUNT_MISMATCH"
  | "CARD_CURRENCY_LOCKED"
  | "CARD_PURCHASE_CURRENCY_MISMATCH";

export class CardCurrencyContractError extends Error {
  readonly code: CardCurrencyContractErrorCode;
  readonly statusCode: number;

  constructor(code: CardCurrencyContractErrorCode, message: string, statusCode: number) {
    super(message);
    this.name = "CardCurrencyContractError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Códigos alfabéticos ISO 4217 ativos aceitos como moeda padrão de cartão.
 * Fonte única do contrato canônico: lista explícita, congelada no código para
 * que a validação não mude silenciosamente com a versão do Node/ICU. A lista
 * corresponde aos códigos de moeda ativos expostos pela plataforma
 * (`Intl.supportedValuesOf("currency")`) no momento da escrita; `XXX`
 * ("nenhuma moeda") nunca é uma moeda padrão válida e fica fora da lista.
 * Qualquer código de três letras fora desta lista (ex.: `ZZZ`) é inválido.
 */
export const ISO_4217_CURRENCY_CODES: ReadonlySet<string> = new Set([
  "AED",
  "AFN",
  "ALL",
  "AMD",
  "ANG",
  "AOA",
  "ARS",
  "AUD",
  "AWG",
  "AZN",
  "BAM",
  "BBD",
  "BDT",
  "BGN",
  "BHD",
  "BIF",
  "BMD",
  "BND",
  "BOB",
  "BRL",
  "BSD",
  "BTN",
  "BWP",
  "BYN",
  "BZD",
  "CAD",
  "CDF",
  "CHF",
  "CLP",
  "CNY",
  "COP",
  "CRC",
  "CUC",
  "CUP",
  "CVE",
  "CZK",
  "DJF",
  "DKK",
  "DOP",
  "DZD",
  "EGP",
  "ERN",
  "ETB",
  "EUR",
  "FJD",
  "FKP",
  "GBP",
  "GEL",
  "GHS",
  "GIP",
  "GMD",
  "GNF",
  "GTQ",
  "GYD",
  "HKD",
  "HNL",
  "HRK",
  "HTG",
  "HUF",
  "IDR",
  "ILS",
  "INR",
  "IQD",
  "IRR",
  "ISK",
  "JMD",
  "JOD",
  "JPY",
  "KES",
  "KGS",
  "KHR",
  "KMF",
  "KPW",
  "KRW",
  "KWD",
  "KYD",
  "KZT",
  "LAK",
  "LBP",
  "LKR",
  "LRD",
  "LSL",
  "LYD",
  "MAD",
  "MDL",
  "MGA",
  "MKD",
  "MMK",
  "MNT",
  "MOP",
  "MRU",
  "MUR",
  "MVR",
  "MWK",
  "MXN",
  "MYR",
  "MZN",
  "NAD",
  "NGN",
  "NIO",
  "NOK",
  "NPR",
  "NZD",
  "OMR",
  "PAB",
  "PEN",
  "PGK",
  "PHP",
  "PKR",
  "PLN",
  "PYG",
  "QAR",
  "RON",
  "RSD",
  "RUB",
  "RWF",
  "SAR",
  "SBD",
  "SCR",
  "SDG",
  "SEK",
  "SGD",
  "SHP",
  "SLE",
  "SLL",
  "SOS",
  "SRD",
  "SSP",
  "STN",
  "SVC",
  "SYP",
  "SZL",
  "THB",
  "TJS",
  "TMT",
  "TND",
  "TOP",
  "TRY",
  "TTD",
  "TWD",
  "TZS",
  "UAH",
  "UGX",
  "USD",
  "UYU",
  "UZS",
  "VES",
  "VND",
  "VUV",
  "WST",
  "XAF",
  "XCD",
  "XCG",
  "XDR",
  "XOF",
  "XPF",
  "XSU",
  "YER",
  "ZAR",
  "ZMW",
  "ZWG",
  "ZWL",
]);

/** Verdadeiro somente para codigos ISO 4217 reais (nao basta ter tres letras). */
function isIso4217CurrencyCode(normalized: string): boolean {
  return ISO_4217_CURRENCY_CODES.has(normalized);
}

/** Verdadeiro somente para valores que normalizam para um codigo ISO 4217 real. */
function hasValidIso4217Currency(value: unknown): boolean {
  return typeof value === "string" && isIso4217CurrencyCode(value.trim().toUpperCase());
}

export function normalizeRequiredCardCurrency(value: unknown): string {
  if (typeof value !== "string") {
    throw new CardCurrencyContractError(
      "CARD_CURRENCY_REQUIRED",
      "Informe a moeda do cartão.",
      400,
    );
  }

  const normalized = value.trim().toUpperCase();

  if (!isIso4217CurrencyCode(normalized)) {
    throw new CardCurrencyContractError(
      "CARD_CURRENCY_INVALID",
      "Informe uma moeda ISO 4217 válida, como BRL, USD ou EUR.",
      400,
    );
  }

  return normalized;
}

/**
 * Regra canônica de elegibilidade monetária para novas compras: o cartão
 * precisa de uma moeda padrão válida (ISO 4217, três letras). Cartões
 * legados sem moeda — ou com moeda inválida — não podem ser recomendados
 * nem usados em novas compras; a ausência deve ser corrigida em Contas e
 * Cartões, sem fallback implícito para BRL. Reutilizada pelo ranking do
 * Dashboard (`rankCardsForPurchase`) e pelo contrato de compra
 * (`resolveCanonicalCardPurchaseCurrency`).
 */
export function hasCanonicalCardCurrencyForPurchase(
  cardCurrency: string | null | undefined,
): boolean {
  if (typeof cardCurrency !== "string") return false;
  try {
    normalizeRequiredCardCurrency(cardCurrency);
    return true;
  } catch {
    return false;
  }
}

export function resolveCanonicalCardPurchaseCurrency(
  cardCurrency: string | undefined,
  clientCurrency: unknown,
): string {
  if (cardCurrency === undefined) {
    throw new CardCurrencyContractError(
      "CARD_CURRENCY_REQUIRED",
      "Defina a moeda do cartão em Contas e Cartões antes de registrar uma compra.",
      409,
    );
  }

  const canonicalCurrency = normalizeRequiredCardCurrency(cardCurrency);

  if (clientCurrency === undefined) {
    return canonicalCurrency;
  }

  const normalizedClientCurrency = normalizeRequiredCardCurrency(clientCurrency);

  if (normalizedClientCurrency !== canonicalCurrency) {
    throw new CardCurrencyContractError(
      "CARD_PURCHASE_CURRENCY_MISMATCH",
      "A moeda informada na compra deve ser igual à moeda padrão do cartão.",
      409,
    );
  }

  return canonicalCurrency;
}

export function assertLinkedPaymentAccountCurrency(
  cardCurrency: string,
  paymentAccountCurrency: string,
): void {
  const canonicalCurrency = normalizeRequiredCardCurrency(cardCurrency);
  const accountCurrency = normalizeRequiredCardCurrency(paymentAccountCurrency);

  if (accountCurrency !== canonicalCurrency) {
    throw new CardCurrencyContractError(
      "CARD_CURRENCY_PAYMENT_ACCOUNT_MISMATCH",
      "A conta de pagamento deve usar a mesma moeda do cartão.",
      409,
    );
  }
}

export function assertCardCurrencyChangeAllowed(
  currentCurrency: string | undefined,
  nextCurrency: string,
  hasFinancialHistory: boolean,
): void {
  if (currentCurrency === undefined) {
    return;
  }

  // A moeda nova é sempre validada estritamente. Uma moeda atual inválida
  // (ex.: código de três letras não-ISO gravado antes do endurecimento da
  // validação) não é uma moeda válida a proteger: a correção para uma moeda
  // válida não é bloqueada pelo travamento de moeda.
  const next = normalizeRequiredCardCurrency(nextCurrency);

  if (!hasValidIso4217Currency(currentCurrency)) {
    return;
  }

  const current = normalizeRequiredCardCurrency(currentCurrency);

  if (current !== next && hasFinancialHistory) {
    throw new CardCurrencyContractError(
      "CARD_CURRENCY_LOCKED",
      "A moeda do cartão não pode ser alterada depois do primeiro lançamento ou fatura.",
      409,
    );
  }
}

export async function assertLinkedPaymentAccountCurrencyForContext(
  context: TenantContext,
  paymentAccountId: string,
  cardCurrency: string,
): Promise<void> {
  const account = await getAccountForContext(context, paymentAccountId);
  assertLinkedPaymentAccountCurrency(cardCurrency, account.currency);
}

export async function assertCardCurrencyChangeAllowedForContext(
  context: TenantContext,
  cardId: string,
  currentCurrency: string | undefined,
  nextCurrency: string,
): Promise<void> {
  if (currentCurrency !== undefined && hasValidIso4217Currency(currentCurrency)) {
    const current = normalizeRequiredCardCurrency(currentCurrency);
    const next = normalizeRequiredCardCurrency(nextCurrency);

    if (current === next) {
      return;
    }
  }

  const rows = await query<{ hasFinancialHistory: boolean }>(
    `select (
       exists(
         select 1 from "Transaction"
         where "organizationId" = $1 and "financialProfileId" = $2 and "cardId" = $3
       ) or exists(
         select 1 from "Invoice"
         where "organizationId" = $1 and "financialProfileId" = $2 and "cardId" = $3
       )
     ) as "hasFinancialHistory"`,
    [context.organizationId, context.financialProfileId, cardId],
  );

  assertCardCurrencyChangeAllowed(
    currentCurrency,
    nextCurrency,
    rows[0]?.hasFinancialHistory ?? false,
  );
}
