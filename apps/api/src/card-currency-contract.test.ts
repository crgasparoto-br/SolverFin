import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  CardCurrencyContractError,
  assertCardCurrencyChangeAllowed,
  assertLinkedPaymentAccountCurrency,
  hasCanonicalCardCurrencyForPurchase,
  normalizeRequiredCardCurrency,
  resolveCanonicalCardPurchaseCurrency,
} from "./card-currency-contract.js";

assert.equal(normalizeRequiredCardCurrency(" usd "), "USD");
assert.equal(normalizeRequiredCardCurrency("EUR"), "EUR");
assert.throws(
  () => normalizeRequiredCardCurrency(undefined),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_REQUIRED" &&
    error.statusCode === 400,
);
assert.throws(
  () => normalizeRequiredCardCurrency("REAL"),
  (error: unknown) =>
    error instanceof CardCurrencyContractError && error.code === "CARD_CURRENCY_INVALID",
);
assert.throws(
  () => normalizeRequiredCardCurrency("ZZZ"),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_INVALID" &&
    error.statusCode === 400,
);
assert.throws(
  () => normalizeRequiredCardCurrency("zzz"),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_INVALID" &&
    error.statusCode === 400,
);
assert.throws(
  () => normalizeRequiredCardCurrency("XXX"),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_INVALID" &&
    error.statusCode === 400,
);

assert.equal(resolveCanonicalCardPurchaseCurrency("USD", undefined), "USD");
assert.equal(resolveCanonicalCardPurchaseCurrency("BRL", undefined), "BRL");
assert.equal(resolveCanonicalCardPurchaseCurrency(" usd ", "USD"), "USD");
assert.throws(
  () => resolveCanonicalCardPurchaseCurrency(undefined, undefined),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_REQUIRED" &&
    error.statusCode === 409,
);
assert.throws(
  () => resolveCanonicalCardPurchaseCurrency("ZZZ", undefined),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_INVALID" &&
    error.statusCode === 400,
);
assert.throws(
  () => resolveCanonicalCardPurchaseCurrency("BRL", "USD"),
  (error: unknown) =>
    error instanceof CardCurrencyContractError && error.code === "CARD_PURCHASE_CURRENCY_MISMATCH",
);

assert.equal(hasCanonicalCardCurrencyForPurchase("BRL"), true);
assert.equal(hasCanonicalCardCurrencyForPurchase("EUR"), true);
assert.equal(hasCanonicalCardCurrencyForPurchase(" usd "), true);
assert.equal(hasCanonicalCardCurrencyForPurchase(null), false);
assert.equal(hasCanonicalCardCurrencyForPurchase(undefined), false);
assert.equal(hasCanonicalCardCurrencyForPurchase("BR"), false);
assert.equal(hasCanonicalCardCurrencyForPurchase("REAL"), false);
assert.equal(hasCanonicalCardCurrencyForPurchase("ZZZ"), false);
assert.equal(hasCanonicalCardCurrencyForPurchase("zzz"), false);
assert.equal(hasCanonicalCardCurrencyForPurchase("XXX"), false);

assert.doesNotThrow(() => assertLinkedPaymentAccountCurrency("usd", " USD "));
assert.throws(
  () => assertLinkedPaymentAccountCurrency("USD", "BRL"),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_PAYMENT_ACCOUNT_MISMATCH",
);

assert.doesNotThrow(() => assertCardCurrencyChangeAllowed(undefined, "USD", true));
assert.doesNotThrow(() => assertCardCurrencyChangeAllowed("USD", "USD", true));
assert.doesNotThrow(() => assertCardCurrencyChangeAllowed("USD", "BRL", false));
assert.doesNotThrow(() => assertCardCurrencyChangeAllowed("ZZZ", "BRL", true));
assert.throws(
  () => assertCardCurrencyChangeAllowed("USD", "BRL", true),
  (error: unknown) =>
    error instanceof CardCurrencyContractError && error.code === "CARD_CURRENCY_LOCKED",
);
assert.throws(
  () => assertCardCurrencyChangeAllowed("BRL", "ZZZ", true),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_INVALID" &&
    error.statusCode === 400,
);
assert.throws(
  () => assertCardCurrencyChangeAllowed("ZZZ", "ZZZ", true),
  (error: unknown) =>
    error instanceof CardCurrencyContractError &&
    error.code === "CARD_CURRENCY_INVALID" &&
    error.statusCode === 400,
);

const migration = readFileSync(
  new URL(
    "../../prisma/migrations/20260907143000_add_card_default_currency/migration.sql",
    import.meta.url,
  ),
  "utf8",
);
assert.match(migration, /WITH currency_candidates AS/i);
assert.match(migration, /UNION ALL/);
assert.match(migration, /COUNT\(DISTINCT "currency"\) = 1/);
assert.match(migration, /BOOL_AND\("currency" ~ '\^\[A-Z\]\{3\}\$'\)/);
assert.match(migration, /card\."currency" IS NULL/);
