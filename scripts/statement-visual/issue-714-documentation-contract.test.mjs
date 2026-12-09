import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const document = readFileSync(new URL("../../docs/GOLDEN_STATEMENT.md", import.meta.url), "utf8");
const adr = readFileSync(
  new URL("../../docs/adr/0018-golden-statement-consolidated-by-currency.md", import.meta.url),
  "utf8",
);
const manualRules = readFileSync(
  new URL("../../docs/ENTRY_FILL_RULES.md", import.meta.url),
  "utf8",
);

// Document-only regression: does not replace Chrome or independent audit.
const obligations = [
  ["approved-heading", /^# Extrato: Golden Screen aprovada visualmente/m],
  ["product-acceptance-date", /14\/10\/2026/],
  ["approved-product-material", /366e02072ee39116cfc50a7bc602273902e516fc/],
  ["integrated-pr-713", /b50ee44238dd9e63129ebc87a3ee31c0965b19f8/],
  ["integrated-pr-721", /8a56d2f3bdb59d5b0d7abeceee63601c1dfbffe5/],
  ["functional-material-713", /07fb199284a7f0bab38148f33d85331aa18403d0/],
  ["responsive-material-721", /fab03d51737a5ecd434aad5e86aa468efe4563db/],
  ["centered-dialogs", /centralizados/i],
  ["new-entry-dialog", /novo/i],
  ["edit-entry-dialog", /editar/i],
  ["clone-entry-dialog", /clonar/i],
  ["individual-account-transfers", /Conta individual.*transferencias recebidas/i],
  ["all-accounts-currency-filter", /Todas as contas.*accountId=all/i],
  ["internal-transfers", /transferencias internas/i],
  ["exchange-transfers", /transferencias cambiais/i],
  ["independent-review-remains-distinct", /parecer tecnico independente|auditoria independente/i],
  ["exact-sha-certification", /certificacao exact-SHA/i],
  ["visual-acceptance-is-not-technical", /Aceite visual de produto/i],
  ["propagation-not-automatic", /nao implementa automaticamente as subissues #715/i],
  ["epic-traceability", /registrado\s+na #702/i],
  ["touch-target-44px", /44 px/i],
  ["design-system-reference", /DESIGN_SYSTEM\.md/],
];

test("issue 714 documentary contract contains 22 distinct checks", () => {
  assert.equal(obligations.length, 22);
  assert.equal(new Set(obligations.map(([name]) => name)).size, 22);
});

for (const [name, pattern] of obligations) {
  test("issue 714 documentation: " + name + " rejects omission and restores", () => {
    assert.match(document, pattern, "Missing contract: " + name);
    const globalFlags = pattern.flags.includes("g") ? pattern.flags : pattern.flags + "g";
    const omitted = document.replace(new RegExp(pattern.source, globalFlags), "");
    assert.doesNotMatch(omitted, pattern, "Omission escaped detection: " + name);
    assert.match(document, pattern, "Restoration failed: " + name);
  });
}

// Cross-document precedence regression: a later feature supersedes only the
// two-action layout, not the original center/focus/financial invariants.
test("issue 714: the #747 footer supersession stays explicit and testable", () => {
  const now =
    /Rodape atual apos a #747 \/ PR #749:[\s\S]*?Essa atualizacao posterior substitui apenas a geometria antiga de/;
  const superseded =
    /Evolução posterior do rodapé — #747 \/ PR #749[\s\S]*?substitui \*\*somente\*\* a geometria de dois botões/;
  const thirdAction = /\*\*Salvar e continuar\*\*/;
  assert.match(document, now);
  assert.match(adr, superseded);
  assert.match(manualRules, thirdAction);
  assert.match(document, /Editar oferece somente Cancelar e Salvar lancamento/);
  assert.match(adr, /no mobile de 320 px, as ações podem ocupar linhas consecutivas/);
  assert.match(document, /centralizacao, foco, conteudo e regras financeiras/);
  // Remove the supersession statement, retaining old historical two-button
  // guidance: this plausible documentary regression must be rejected.
  assert.doesNotMatch(document.replace(now, ""), now);
  assert.doesNotMatch(adr.replace(superseded, ""), superseded);
});

// The current financial contract must not be satisfied by unrelated historical
// mentions elsewhere in the document. Audit only the normative composition.
function assertCurrentTransferContract(source) {
  const composition = source.split("## Composicao\n")[1]?.split("## Componentes de escolha")[0];
  assert.ok(composition, "The current composition section must exist");
  assert.match(
    composition,
    /Conta individual:[\s\S]*?Entradas inclui receitas e transferencias recebidas; Saidas[\s\S]*?transferencias enviadas/,
    "Individual accounts must include both transfer legs in their cards",
  );
  assert.match(
    composition,
    /Todas as contas \([\s\S]*?accountId=all[\s\S]*?\):[\s\S]*?mesma moeda[\s\S]*?nao inflam Entradas\/Saidas/,
    "All-account same-currency transfers must not inflate cards",
  );
  assert.match(
    composition,
    /transferencias cambiais entram nos cards[\s\S]*?perna da moeda selecionada, sem conversao implicita/,
    "Foreign-exchange legs must use only the selected currency",
  );
  assert.doesNotMatch(
    composition,
    /transferencias? (?:recebidas? )?nao (?:entram|integram|contam) (?:nos )?cards? individuais?/i,
    "An appended current-contract contradiction must be rejected",
  );
}

test("issue 714: current card contract rejects contradictory individual/all/FX mutations", () => {
  assertCurrentTransferContract(document);
  const contraryIndividual = document.replace(
    "Entradas inclui receitas e transferencias recebidas; Saidas",
    "Entradas inclui receitas; transferencias recebidas nao entram; Saidas",
  );
  const contraryAll = document.replace(
    "mas nao inflam Entradas/Saidas",
    "mas inflam Entradas/Saidas",
  );
  const contraryFx = document.replace(
    "pela perna da moeda selecionada, sem conversao implicita",
    "pela perna de origem, somando moedas sem conversao",
  );
  const appendedContradiction = document.replace(
    "## Componentes de escolha e confirmacao",
    "Transferencias nao entram nos cards individuais.\n\n## Componentes de escolha e confirmacao",
  );
  for (const mutated of [contraryIndividual, contraryAll, contraryFx, appendedContradiction]) {
    assert.notEqual(mutated, document, "The adversarial mutation must actually change the source");
    assert.throws(() => assertCurrentTransferContract(mutated), assert.AssertionError);
  }
  assertCurrentTransferContract(document);
});

// The decision supersedes historical certification, never historical Git facts.
// This contract is documentary only; the external review must still be real.
test("issue 714: prospective assurance is documented without retroactive approval", () => {
  const historical =
    /historical review obligation as `superseded-by-prospective-review` only[\s\S]*?never as `passed`/;
  const mode = /`operator-attested-session-review`, with `third_party_identity_proven=false`/;
  const pending = /OBL-003, OBL-008 and OBL-021 remain deferred/;
  const protectedGate = /`Delivery V2 gate`/;
  const closeout = readFileSync(
    new URL("../../docs/audits/ISSUE_714_CLOSEOUT_LEDGER.md", import.meta.url),
    "utf8",
  );
  for (const pattern of [historical, mode, pending, protectedGate]) {
    assert.match(closeout, pattern);
  }
  assert.doesNotMatch(closeout.replace(historical, ""), historical);
  assert.doesNotMatch(closeout.replace(mode, ""), mode);
  assert.doesNotMatch(closeout.replace(pending, ""), pending);
});

test("issue 714: current inventory rejects stale 22-obligation closure", () => {
  const closeout = readFileSync(
    new URL("../../docs/audits/ISSUE_714_CLOSEOUT_LEDGER.md", import.meta.url),
    "utf8",
  );
  function assertCurrentInventory(source) {
    const section = source
      .split("## Current canonical inventory (10 November 2026)\n")[1]
      ?.split("## Historical 4 November implementation ledger")[0];
    assert.ok(section, "Current inventory must be an explicit section");
    assert.match(section, /\*\*26 obligations\*\*/);
    assert.match(section, /\*\*19 covered \/ 7 deferred\*\*/);
    assert.match(section, /OBL-023, OBL-024, OBL-025, OBL-026/);
    assert.match(section, /rulesets #25007371 and #18882937 still require only `Delivery V2 gate`/);
    assert.match(section, /new direct result-only child/);
    assert.doesNotMatch(section, /19\/22|22 obligations from the full current/);
  }
  assertCurrentInventory(closeout);
  const mutations = [
    closeout.replace("**26 obligations**", "**22 obligations**"),
    closeout.replace("**19 covered / 7 deferred**", "**19 covered / 3 deferred**"),
    closeout.replace("OBL-023, OBL-024, OBL-025, OBL-026", "OBL-023, OBL-024, OBL-025"),
    closeout.replace("new direct result-only child", "inherited prior certificate"),
    closeout.replace("still require only `Delivery V2 gate`", "already require session review"),
  ];
  for (const mutated of mutations) {
    assert.notEqual(mutated, closeout, "Mutation must change the document");
    assert.throws(() => assertCurrentInventory(mutated), assert.AssertionError);
  }
  assertCurrentInventory(closeout);
});

const adr0019 = readFileSync(
  new URL("../../docs/adr/0019-operator-attested-session-review.md", import.meta.url),
  "utf8",
);
const postMergeReviewClauses = [
  "exige PR aberta e pronta para revisao",
  "Nao tentar obter aprovacao retroativa na #760",
  "O recibo do ensaio vale somente para a PR, issue, base, material, HEAD e preview efetivamente verificados.",
  "Somente apos esses ensaios, um administrador autorizado adiciona",
  "sem remover `Delivery V2 gate`",
  "Um recibo verde da PR de ensaio nao encerra automaticamente a #714",
];
const documentaryPhaseClauses = [
  "permite certificar somente o roteiro documental",
  "o certificado documental nao e recibo do ensaio nem aprovacao independente",
  "O ensaio operacional permanece obrigatorio antes do encerramento da #762 ou da #714",
  "A fase documental nao muda os rulesets nem dispensa `Delivery V2 gate`",
];
function assertDocumentaryPhaseBoundary(source) {
  const section = source
    .split("### Fase documental da PR #813 (06/12/2026)\n")[1]
    ?.split("\n### Ensaio operacional de recuperacao")[0];
  assert.ok(section, "The documentary phase must stay distinct from the operating trial");
  for (const clause of documentaryPhaseClauses) {
    assert.ok(section.includes(clause), `Missing documentary phase boundary: ${clause}`);
  }
}

function assertProspectiveRecoveryBoundary(source) {
  const section = source
    .split("## Homologacao M2 apos a integracao da PR #760\n")[1]
    ?.split("\n## Contexto")[0];
  assert.ok(section, "The post-integration procedure must be explicit");
  for (const clause of postMergeReviewClauses) {
    assert.ok(section.includes(clause), `Missing governance boundary: ${clause}`);
  }
}

test("issue 762: post-integration procedure preserves exact-target and administrative boundaries", () => {
  assertProspectiveRecoveryBoundary(adr0019);
});

test("issue 762: omitting any prospective-review safeguard is detected without changing the verifier", () => {
  for (const clause of postMergeReviewClauses) {
    const mutated = adr0019.replace(clause, "REMOVIDO");
    assert.notEqual(mutated, adr0019);
    assert.throws(() => assertProspectiveRecoveryBoundary(mutated), /Missing governance boundary/);
  }
  assertProspectiveRecoveryBoundary(adr0019);
});

test("issue 762: documentary certification does not approve the operating trial", () => {
  assertDocumentaryPhaseBoundary(adr0019);
  for (const clause of documentaryPhaseClauses) {
    assert.throws(
      () => assertDocumentaryPhaseBoundary(adr0019.replace(clause, "REMOVIDO")),
      /Missing documentary phase boundary/,
    );
  }
});

const bootstrapGuide = readFileSync(
  new URL("../../docs/quality/SESSION_REVIEW_BOOTSTRAP.md", import.meta.url),
  "utf8",
);
function assertCurrentBootstrapGuide(guide) {
  const current = guide.split("## Registro historico do bootstrap")[0];
  assert.match(current, /#760 ja foi integrada e nao e alvo elegivel/);
  assert.match(current, /nao emite recibo e nao altera protecoes/);
  const collection = guide
    .split("## Solicitar pacote para uma PR de ensaio elegivel")[1]
    ?.split("## Testes reproduziveis")[0];
  assert.ok(collection, "The current collection procedure must state eligibility");
  assert.match(collection, /PR real, aberta e pronta para revisao/);
  assert.match(collection, /--pr "\$\{PR_DE_ENSAIO:\?/);
  assert.doesNotMatch(
    guide,
    /--pr\s+760\b/,
    "A merged historical PR cannot be the collection example",
  );
}
test("issue 762: historical bootstrap cannot route a new review to merged PR 760", () => {
  assertCurrentBootstrapGuide(bootstrapGuide);
  assert.throws(() =>
    assertCurrentBootstrapGuide(
      bootstrapGuide.replace(/--pr "\$\{PR_DE_ENSAIO:[^}]*\}"/, "--pr 760"),
    ),
  );
});

test("issue 762: superseded PR 760 instructions are labeled on their own lines", () => {
  const cases = [
    [closeoutLedger, "For the current PR #760,", "**Historical snapshot (not current):** "],
    [
      closeoutLedger,
      "Run the canonical official builders and prepublication validation for #714 / PR #760",
      "**Historical procedure (do not execute):** ",
    ],
    [
      bootstrapGuide,
      "recertificar a PR #760 na base resultante",
      "**Procedimento historico (nao executar):** ",
    ],
  ];
  for (const [source, phrase, marker] of cases) {
    const requireLocalMarker = (text) => {
      const lines = text.split("\n").filter((line) => line.includes(phrase));
      assert.equal(lines.length, 1, "Keep the historical instruction uniquely traceable");
      assert.ok(lines[0].includes(marker), "Historical instruction must be labeled on its line");
    };
    requireLocalMarker(source);
    const unlabeled = source.replace(marker, "");
    assert.notEqual(unlabeled, source);
    assert.throws(() => requireLocalMarker(unlabeled), /Historical instruction must be labeled/);
  }
});

const governanceWorkflowPaths = [
  "../../.github/workflows/session-review-contract.yml",
  "../../.github/workflows/session-review-evidence.yml",
];

function governanceSuites(source) {
  return [...new Set(source.match(/tests\/test_session_review(?:_[a-z_]+)?\.py/g) ?? [])].sort();
}

function assertGovernanceSuiteParity(guide) {
  const recipe = guide.split("## Testes reproduziveis")[1]?.split("## Ativacao operacional")[0];
  assert.ok(recipe, "The active governance recipe is required");
  const actual = governanceSuites(recipe);
  for (const workflowPath of governanceWorkflowPaths) {
    const workflow = readFileSync(new URL(workflowPath, import.meta.url), "utf8");
    const expected = governanceSuites(workflow);
    assert.ok(expected.length, "No workflow governance suite was found");
    assert.deepEqual(actual, expected, "Governance suite differs from the protected workflow");
  }
}

test("issue 762: local governance recipe covers the protected workflows' exact suites", () => {
  assertGovernanceSuiteParity(bootstrapGuide);
});

test("issue 762: the governance recipe cannot omit certificate tests", () => {
  const missingCertificate = bootstrapGuide.replace(
    " tests/test_session_review_certificate.py",
    "",
  );
  assert.notEqual(bootstrapGuide, missingCertificate);
  assert.throws(() => assertGovernanceSuiteParity(missingCertificate), /Governance suite differs/);
});

test("issue 762: a historical certificate reference does not complete the active recipe", () => {
  const historicalOnly = bootstrapGuide
    .replace(" tests/test_session_review_certificate.py", "")
    .replace(
      "## Ativacao operacional M2 no plano original — registro historico",
      "## Ativacao operacional M2 no plano original — registro historico\n\ntests/test_session_review_certificate.py",
    );
  assert.throws(() => assertGovernanceSuiteParity(historicalOnly), /Governance suite differs/);
  assertGovernanceSuiteParity(bootstrapGuide);
});

const closeoutLedger = readFileSync(
  new URL("../../docs/audits/ISSUE_714_CLOSEOUT_LEDGER.md", import.meta.url),
  "utf8",
);
const historicalLedgerInstruction =
  "Run the canonical official builders and prepublication validation for #714 / PR #760 on the current material SHA.";

function assertHistoricalLedgerBoundary(ledger) {
  const [current, history] = ledger.split("\n---\n\n");
  assert.ok(history, "Keep the current guidance separate from historical custody");
  assert.match(current, /PR #760\].*as merged in `72323bae8a6a920347da6a79164371111ee06e90`/);
  assert.match(
    current,
    /\*\*historical only\*\*, not instructions to reopen, recertify or approve #760/,
  );
  assert.match(current, /PR #813 covers only the documentary roadmap/);
  assert.match(current, /Keep #762, #714 and #702 open/);
  assert.ok(
    !current.includes(historicalLedgerInstruction),
    "A historical command cannot govern the active trial",
  );
  assert.ok(
    history.includes(historicalLedgerInstruction),
    "Preserve the historical instruction as evidence",
  );
}

test("issue 762: closeout ledger separates current recovery from original PR 760 custody", () => {
  assertHistoricalLedgerBoundary(closeoutLedger);
});

test("issue 762: closeout ledger rejects moving a stale instruction into current guidance", () => {
  const later = closeoutLedger.replace(
    "\n---\n\n",
    "\n" + historicalLedgerInstruction + "\n\n---\n\n",
  );
  assert.throws(() => assertHistoricalLedgerBoundary(later), /historical command cannot govern/);
});

test("issue 762: closeout ledger retains the historic instruction without reopening PR 760", () => {
  assert.throws(
    () => assertHistoricalLedgerBoundary(closeoutLedger.replace(historicalLedgerInstruction, "")),
    /Preserve the historical instruction/,
  );
  assertHistoricalLedgerBoundary(closeoutLedger);
});

test("issue 762: the archived stage A cannot direct recertification of merged PR 763", () => {
  const stageA = readFileSync(
    new URL("../../docs/quality/TRUSTED_SESSION_REVIEW_BOOTSTRAP.md", import.meta.url),
    "utf8",
  );
  const marker = "**Instrução histórica (não executar):**";
  const redirect =
    "../adr/0019-operator-attested-session-review.md#homologacao-m2-apos-a-integracao-da-pr-760";
  const assertArchivedStage = (text) => {
    const lines = text.split("\n").filter((line) => line.includes("recertificar o handoff"));
    assert.equal(lines.length, 1, "Keep the original proposal traceable");
    assert.ok(lines[0].startsWith(marker), "Historical stage A directive must be marked inline");
    assert.match(lines[0], /PR #763/);
    assert.match(lines[0], /Não ativar.*alterar rulesets/);
    assert.ok(text.includes(redirect), "Current trials must use the current prospective ADR");
  };
  assertArchivedStage(stageA);
  assert.throws(
    () => assertArchivedStage(stageA.replace(marker, "")),
    /Historical stage A directive must be marked inline/,
  );
  assert.throws(
    () => assertArchivedStage(stageA.replace(redirect, "#")),
    /Current trials must use the current prospective ADR/,
  );
});

test("issue 762: historical PR 760 is not the current handoff or review target", () => {
  const assertHistoricalTargets = (ledger, guide) => {
    const handoff = ledger.split("\n").filter((line) => line.includes("A subsequent merge"));
    const review = guide
      .split("\n")
      .filter((line) => line.includes("A revisao da #760 deve ocorrer"));
    assert.equal(handoff.length, 1, "Keep the historical handoff passage traceable");
    assert.equal(review.length, 1, "Keep the historical review passage traceable");
    assert.match(
      handoff[0],
      /^\*\*Historical target: PR #760 \(do not execute\)\.\*\*/,
      "Keep merged #760 out of the current handoff route",
    );
    assert.match(
      review[0],
      /^\*\*Alvo historico: PR #760 \(nao executar\)\.\*\*/,
      "Keep merged #760 out of the current review route",
    );
    assert.match(ledger, /For a new eligible trial PR, a material change requires fresh exact-SHA/);
    assert.match(
      guide,
      /Para uma PR de ensaio elegivel, permanece obrigatoria a conversa separada/,
    );
    assert.match(guide, /tres casos JUnit distintos por requisito/);
  };
  assertHistoricalTargets(closeoutLedger, bootstrapGuide);
  assert.throws(
    () =>
      assertHistoricalTargets(
        closeoutLedger.replace("**Historical target: PR #760 (do not execute).** ", ""),
        bootstrapGuide,
      ),
    /Keep merged #760 out of the current handoff route/,
  );
  assert.throws(
    () =>
      assertHistoricalTargets(
        closeoutLedger,
        bootstrapGuide.replace("**Alvo historico: PR #760 (nao executar).** ", ""),
      ),
    /Keep merged #760 out of the current review route/,
  );
});
