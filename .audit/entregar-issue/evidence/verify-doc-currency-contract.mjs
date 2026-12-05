#!/usr/bin/env node
/**
 * Verificador documental do contrato HTTP de moeda (A-008, issue #811 / PR #812).
 *
 * Confronta as afirmações de contrato de moeda nos docs com o comportamento real
 * de `apps/api/src/card-currency-contract.ts`, lido dos bytes do material:
 *   - criação sem moeda        -> HTTP 400 CARD_CURRENCY_REQUIRED
 *   - criação/moeda inválida   -> HTTP 400 CARD_CURRENCY_INVALID
 *   - compra, cartão existente sem moeda cadastrada -> HTTP 409 CARD_CURRENCY_REQUIRED
 *   - compra/moeda inválida    -> HTTP 400 CARD_CURRENCY_INVALID
 *
 * O comportamento do código é DERIVADO do fonte (não hardcoded): o script extrai
 * os (code, statusCode) dos `throw new CardCurrencyContractError(...)` nos ramos
 * `typeof value !== "string"`, `!isIso4217CurrencyCode(...)` de
 * `normalizeRequiredCardCurrency` e `cardCurrency === undefined` de
 * `resolveCanonicalCardPurchaseCurrency`. Se o fonte mudar de forma, o script
 * falha fechado ("oracle cannot parse contract") em vez de aprovar no silêncio.
 *
 * Cada afirmação documental é checada por substring obrigatória + substring
 * proibida (a afirmação contraditória antiga). O controle negativo real é
 * rodar este mesmo script contra uma cópia dos docs com a frase antiga de
 * `CARDS.md:102` restaurada ("a ausencia e rejeitada com HTTP 409"): o
 * script deve sair com exit 2 nomeando a contradição.
 *
 * Uso:
 *   node verify-doc-currency-contract.mjs --repo <root> --head <sha40>
 *     [--docs-dir <dir>] [--contract <path>] [--out <report.json>]
 * Exit 0: todas as afirmações conferem. Exit 2: contradição ou parse falho.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith("--")) {
      out[argv[i].slice(2)] = argv[i + 1];
      i++;
    }
  }
  return out;
}

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function braceBody(src, startIdx) {
  const open = src.indexOf("{", startIdx);
  if (open === -1) throw new Error("oracle cannot parse contract: no function body");
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") {
      depth--;
      if (depth === 0) return src.slice(open, i + 1);
    }
  }
  throw new Error("oracle cannot parse contract: unbalanced braces");
}

function findThrow(body, anchorRegex) {
  const anchor = body.search(anchorRegex);
  if (anchor === -1) return null;
  const tail = body.slice(anchor);
  const m = tail.match(
    /new CardCurrencyContractError\(\s*"([A-Z_]+)",\s*"[^"]*",\s*(\d+)\s*,?\s*\)/,
  );
  if (!m) return null;
  return { code: m[1], status: Number(m[2]) };
}

/** Deriva o comportamento real do contrato a partir dos bytes do fonte. */
function deriveCodeBehavior(contractSrc) {
  const normIdx = contractSrc.indexOf("export function normalizeRequiredCardCurrency");
  const purchIdx = contractSrc.indexOf("export function resolveCanonicalCardPurchaseCurrency");
  if (normIdx === -1 || purchIdx === -1) {
    throw new Error("oracle cannot parse contract: functions not found");
  }
  const normBody = braceBody(contractSrc, normIdx);
  const purchBody = braceBody(contractSrc, purchIdx);
  const creationMissing = findThrow(normBody, /typeof value !==\s*"string"/);
  const creationInvalid = findThrow(normBody, /!isIso4217CurrencyCode\(normalized\)/);
  const purchaseMissing = findThrow(purchBody, /cardCurrency === undefined/);
  if (!creationMissing || !creationInvalid || !purchaseMissing) {
    throw new Error("oracle cannot parse contract: expected throws not found");
  }
  // Compra com moeda inválida passa por normalizeRequiredCardCurrency (chamada
  // explícita no corpo de resolveCanonicalCardPurchaseCurrency).
  if (!/normalizeRequiredCardCurrency\(cardCurrency\)/.test(purchBody)) {
    throw new Error("oracle cannot parse contract: purchase path does not call normalize");
  }
  return {
    creationMissing,
    creationInvalid,
    purchaseMissing,
    purchaseInvalid: creationInvalid,
  };
}

// Afirmações documentais: cada uma exige a substring obrigatória presente e a
// substring proibida (a afirmação contraditória) ausente no mesmo arquivo.
const CLAIMS = [
  {
    id: "DOC-CARDS-CREATION-MISSING",
    doc: "docs/CARDS.md",
    flow: "creation",
    condition: "absent",
    expected: { code: "CARD_CURRENCY_REQUIRED", status: 400 },
    required: "a ausencia tambem e rejeitada com HTTP 400 (`CARD_CURRENCY_REQUIRED`)",
    forbidden: "a ausencia e rejeitada com HTTP 409",
  },
  {
    id: "DOC-CARDS-CREATION-INVALID",
    doc: "docs/CARDS.md",
    flow: "creation",
    condition: "invalid",
    expected: { code: "CARD_CURRENCY_INVALID", status: 400 },
    required: "codigos inexistentes (ex.: ZZZ) sao rejeitados com HTTP 400 (`CARD_CURRENCY_INVALID`)",
    forbidden: "HTTP 409 (`CARD_CURRENCY_INVALID`)",
  },
  {
    id: "DOC-CARDS-PURCHASE-MISSING",
    doc: "docs/CARDS.md",
    flow: "purchase",
    condition: "absent",
    expected: { code: "CARD_CURRENCY_REQUIRED", status: 409 },
    required: "O HTTP 409 (`CARD_CURRENCY_REQUIRED`) vale somente para a compra em cartao existente sem moeda cadastrada",
    forbidden: null,
  },
  {
    id: "DOC-CARDS-PURCHASE-ABSENT-409",
    doc: "docs/CARDS.md",
    flow: "purchase",
    condition: "absent",
    expected: { code: "CARD_CURRENCY_REQUIRED", status: 409 },
    required: "a compra nele seria rejeitada com HTTP 409",
    forbidden: null,
  },
  {
    id: "DOC-CARDS-PURCHASE-INVALID",
    doc: "docs/CARDS.md",
    flow: "purchase",
    condition: "invalid",
    expected: { code: "CARD_CURRENCY_INVALID", status: 400 },
    required: "com HTTP 400 (`CARD_CURRENCY_INVALID`) quando a moeda informada nao e um codigo",
    forbidden: "HTTP 409 (`CARD_CURRENCY_INVALID`)",
  },
  {
    id: "DOC-API-DASHBOARD-PURCHASE-MISSING",
    doc: "docs/API_DASHBOARD_OVERVIEW.md",
    flow: "purchase",
    condition: "absent",
    expected: { code: "CARD_CURRENCY_REQUIRED", status: 409 },
    required: "bloqueada com HTTP 409 (`CARD_CURRENCY_REQUIRED`) quando a moeda está",
    forbidden: null,
  },
  {
    id: "DOC-API-DASHBOARD-PURCHASE-INVALID",
    doc: "docs/API_DASHBOARD_OVERVIEW.md",
    flow: "purchase",
    condition: "invalid",
    expected: { code: "CARD_CURRENCY_INVALID", status: 400 },
    required: "com HTTP 400 (`CARD_CURRENCY_INVALID`) quando a moeda",
    forbidden: "HTTP 409 (`CARD_CURRENCY_INVALID`)",
  },
  {
    id: "DOC-DASHBOARD-PURCHASE-MISSING",
    doc: "docs/DASHBOARD.md",
    flow: "purchase",
    condition: "absent",
    expected: { code: "CARD_CURRENCY_REQUIRED", status: 409 },
    required: "a compra neles é bloqueada com HTTP 409",
    forbidden: null,
  },
  {
    id: "DOC-DASHBOARD-PURCHASE-INVALID",
    doc: "docs/DASHBOARD.md",
    flow: "purchase",
    condition: "invalid",
    expected: { code: "CARD_CURRENCY_INVALID", status: 400 },
    required: "com HTTP 400 (`CARD_CURRENCY_INVALID`)",
    forbidden: "HTTP 409 (`CARD_CURRENCY_INVALID`)",
  },
  {
    id: "DOC-INVOICES-CREATION-MISSING",
    doc: "docs/API_CREDIT_CARDS_INVOICES.md",
    flow: "creation",
    condition: "absent",
    expected: { code: "CARD_CURRENCY_REQUIRED", status: 400 },
    required: "a ausencia e rejeitada com HTTP 400 (`CARD_CURRENCY_REQUIRED`)",
    forbidden: "a ausencia e rejeitada com HTTP 409",
  },
  {
    id: "DOC-INVOICES-CREATION-INVALID",
    doc: "docs/API_CREDIT_CARDS_INVOICES.md",
    flow: "creation",
    condition: "invalid",
    expected: { code: "CARD_CURRENCY_INVALID", status: 400 },
    required: "um codigo inexistente (ex.: ZZZ) com HTTP 400 (`CARD_CURRENCY_INVALID`)",
    forbidden: "HTTP 409 (`CARD_CURRENCY_INVALID`)",
  },
  {
    id: "DOC-INVOICES-EXAMPLE-CURRENCY",
    doc: "docs/API_CREDIT_CARDS_INVOICES.md",
    flow: "creation",
    condition: "example",
    expected: null,
    check_code: false,
    required: '"currency": "BRL"',
    forbidden: null,
  },
];

function main() {
  const args = parseArgs(process.argv.slice(2));
  const repo = resolve(args.repo || process.cwd());
  const docsDir = args["docs-dir"] ? resolve(args["docs-dir"]) : resolve(repo, "docs");
  const contractPath =
    args.contract || resolve(repo, "apps/api/src/card-currency-contract.ts");
  const head = args.head || "";
  const selfPath = fileURLToPath(import.meta.url);
  const selfSha = sha256(readFileSync(selfPath, "utf8"));

  const contractSrc = readFileSync(contractPath, "utf8");
  const behavior = deriveCodeBehavior(contractSrc);
  const behaviorByKey = {
    "creation:absent": behavior.creationMissing,
    "creation:invalid": behavior.creationInvalid,
    "purchase:absent": behavior.purchaseMissing,
    "purchase:invalid": behavior.purchaseInvalid,
  };

  const results = [];
  const contradictions = [];
  for (const claim of CLAIMS) {
    const docText = readFileSync(resolve(docsDir, claim.doc.replace(/^docs\//, "")), "utf8");
    // Normaliza quebras de linha para as checagens de substring (as frases
    // atravessam linhas nos docs); o sha256 continua sobre os bytes crus.
    const docFlat = docText.replace(/\s+/g, " ");
    const docSha = sha256(docText);
    const key = `${claim.flow}:${claim.condition}`;
    const codeBehavior = behaviorByKey[key] || null;
    const checkCode = claim.check_code !== false;
    const codeMatches =
      !checkCode ||
      (codeBehavior !== null &&
        codeBehavior.code === claim.expected.code &&
        codeBehavior.status === claim.expected.status);
    const requiredFound = docFlat.includes(claim.required.replace(/\s+/g, " "));
    const forbiddenFound =
      claim.forbidden !== null && docFlat.includes(claim.forbidden.replace(/\s+/g, " "));
    const match = codeMatches && requiredFound && !forbiddenFound;
    const result = {
      id: claim.id,
      doc: claim.doc,
      doc_sha256: docSha,
      flow: claim.flow,
      condition: claim.condition,
      expected: claim.expected,
      code_behavior: codeBehavior,
      required_substring: claim.required,
      required_found: requiredFound,
      forbidden_substring: claim.forbidden,
      forbidden_found: forbiddenFound,
      match,
    };
    results.push(result);
    if (!match) {
      contradictions.push(
        `${claim.id} (${claim.doc}, ${claim.flow}/${claim.condition}): ` +
          `code=${codeBehavior ? `${codeBehavior.code}/${codeBehavior.status}` : "n/a"} ` +
          `expected=${claim.expected ? `${claim.expected.code}/${claim.expected.status}` : "n/a"} ` +
          `required_found=${requiredFound} forbidden_found=${forbiddenFound}`,
      );
    }
  }

  const verdict = contradictions.length === 0 ? "PASS" : "FAIL";
  const report = {
    verifier: "evidence/verify-doc-currency-contract.mjs",
    verifier_sha256: selfSha,
    material_head_sha: head,
    contract_path: "apps/api/src/card-currency-contract.ts",
    contract_sha256: sha256(contractSrc),
    code_behavior: behavior,
    claims_checked: results.length,
    claims_matched: results.filter((r) => r.match).length,
    verdict,
    contradictions,
    results,
  };
  if (args.out) writeFileSync(resolve(args.out), JSON.stringify(report, null, 2) + "\n");
  if (verdict === "PASS") {
    console.log(`DOC-CURRENCY-CONTRACT PASS: ${results.length}/${results.length} claims match code on ${head}`);
    return 0;
  }
  console.log(`DOC-CURRENCY-CONTRACT FAIL: ${contradictions.length} contradiction(s)`);
  for (const c of contradictions) console.log(`  CONTRADICTION: ${c}`);
  return 2;
}

process.exit(main());
