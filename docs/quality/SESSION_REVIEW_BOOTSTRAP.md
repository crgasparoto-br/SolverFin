# Session review — bootstrap e limites de garantia

## Estado vigente — fase documental prospectiva

O [ADR 0019](../adr/0019-operator-attested-session-review.md#homologacao-m2-apos-a-integracao-da-pr-760) governa os usos atuais deste roteiro. A PR #760 ja foi integrada e nao e alvo elegivel para coleta ou aprovacao nova. A fase documental da #813 nao e um ensaio operacional, nao emite recibo e nao altera protecoes. A politica instalada em `develop` e `main` usa `mode=enabled` apenas para avaliacao, e os rulesets ainda exigem `Delivery V2 gate`. O ensaio real, a recusa, a revogacao e o read-back continuam pendentes.

## Registro historico do bootstrap — 09/11/2026

**Estado em 09/11/2026:** Issue #762, Etapa A integrada em `develop` via PR #770 no merge `f0b82f29230e64faca7f4cd49b4bfadd8793d0b3`; politica `mode=disabled`. Esta PR #763 implementa o bootstrap B com workflows e verificadores; nao ativa checks de aprovacao nem decide a equivalencia de garantia.

**Identidade e certificacao:** O material reconciliado sobre a nova `develop` exige testes e certificado `critical` NOVOS para o HEAD e merge preview correntes. O handoff result-only antigo de #763 (`8ce159847efa608f89c79677e3934733ed314b3a`) e os certificados da #770 pertencem a SHAs anteriores e NAO validam esta entrega. A instalacao em `main`, testes reais de revogacao e decisao administrativa permanecem M2. Os itens A-763-03..11 abaixo representam historico, nao readiness atual.

**Fonte oficial historica deste bootstrap:** `crgasparoto-br/skill@a28be10db466631cd5e5e4dbe0429da250cd8b42`, `docs/WEB_INDEPENDENT_AUDIT.md`.

Este bootstrap **nao fecha F-714-06** nem comprova parecer independente, embora ja inclua em branch candidata o codigo de verificacao e publicacao do futuro Check Run. A politica desabilitada recusa qualquer sucesso de revisao; a instalacao e o opt-in em duas bases confiaveis continuam necessarios. O modo futuro sera `operator-attested-session-review`, explicitamente sem prova de segunda identidade.

## Entrega nesta etapa

- Politica com operador GitHub numerico e limite de garantia, inicialmente desativada.
- Contrato oficial `SOLVERIT_SESSION_REVIEW_V1` e testes positivos, negativos e regressivos.
- Coletor de pacote neutro de issue/PR, SHAs, preview, Git blobs, certificado e observacoes CI; nao copia conclusoes da implementacao.
- Workflow read-only de pacote e workflow de testes sem privilegios de escrita. O novo workflow `session-review-evidence.yml` executa casos reais no commit do candidato e preserva JUnit e certificado exact-SHA; o candidato nao recebe token de escrita.
- Verificador em `scripts/verify_session_review.py`: somente codigo trusted, consulta politica identica em base e default, exige comentario posterior ao certificado, controle de revogacao, testes positivos/negativos/regressao por obrigacao e publica (apos ativacao) `Verify session review (exact SHA)` com `checks: write`. Nao ha nenhum sucesso de aprovacao emitido nesta PR.

## Solicitar pacote para uma PR de ensaio elegivel

O proprietario da conta pode comentar na PR somente:

```text
/solverit-audit-packet
```

O workflow usa `github.workflow_sha` como codigo confiavel, confirma o comentario autenticado e envia o artifact `solverfin-neutral-audit-packet`. Sem politica identica em default/base, handoff valido, filiacao result-only e merge preview autentico, a coleta falha. Um pacote obtido nao prova que a auditoria ocorreu.

O exemplo so vale apos identificar uma PR real, aberta e pronta para revisao, e comprovar os demais requisitos do ADR 0019. A PR historica #760 nao e um alvo permitido. Use o numero previamente registrado para o ensaio:

```sh
python scripts/prepare_session_review_packet.py --repo crgasparoto-br/SolverFin --pr "${PR_DE_ENSAIO:?defina o numero da PR elegivel do ensaio}" --output /tmp/solverfin-review-packet.json
```

## Testes reproduziveis

A receita abaixo acompanha a suite de governanca dos workflows de contrato e evidencia, incluindo o certificado. Resultado local nao substitui CI autenticada, parecer independente ou ensaio operacional.

```sh
# SOLVERFIN_PREFLIGHT_SKILL_ROOT deve apontar para checkout oficial da Skill no SHA fixado
# 62ee7ae7c0d3c58c63304cfbc83805b1a18e8a22 (preparacao candidata), sem credenciais no checkout.
: "${SOLVERFIN_PREFLIGHT_SKILL_ROOT:?informe o checkout antecipadamente verificado}"
export SOLVERFIN_PREFLIGHT_SKILL_ROOT
python -m pytest -q tests/test_session_review.py tests/test_session_review_packet.py tests/test_session_review_verifier.py tests/test_session_review_certificate.py tests/test_session_review_trusted_producers.py tests/test_session_review_target_preflight.py tests/test_session_review_release.py
```

## Ativacao operacional M2 no plano original — registro historico

O texto abaixo preserva o plano original do bootstrap. Para qualquer trabalho novo, prevalece o estado vigente acima e o ADR 0019.

**Procedimento historico (nao executar):** A rotina de verificacao foi preparada, mas nao pode ser usada pela PR que a introduz como fonte de autoridade. E necessario instalar e comprovar os mesmos bytes em `develop` e `main`, executar ataques positivos e negativos reais, registrar aceite explicito do modelo de garantia, revalidar rulesets e recertificar a PR #760 na base resultante. O workflow de evidencia produz artefato `session-review-evidence-<SHA>` com `junit.xml`, `session-review-evidence.json` e certificado, exigindo que os controles realmente tenham sido executados.

**Alvo historico: PR #760 (nao executar).** A revisao da #760 deve ocorrer numa **conversa diferente**, com URL real fornecida pelo operador.

Para uma PR de ensaio elegivel, permanece obrigatoria a conversa separada, com referencia real fornecida pelo operador. Na ausencia da conversa original, usar somente proveniencia GitHub que a politica confiavel habilite e que o verificador autentique. O novo check so pode terminar `success` quando um parecer completo possuir cobertura por obrigacao e tres casos JUnit distintos por requisito, com fontes e SHA-256 de linhas; mero CI verde, comentario de implementacao e bundle de teste nao bastam. O modo desabilitado, fontes divergentes, revisao ausente e arquivo de evidencia desatualizado bloqueiam.
O coletor deriva `develop` ou `main` somente da PR autenticada e exige a mesma base no certificado.
Antes de aceitar CI como evidencia, o verificador compara os Git blobs dos workflows tecnicos
no material e no HEAD publicado contra os bytes da base protegida; YAML candidato adulterado
nao pode produzir prova valida apenas por manter o nome do check.

Antes da instalacao, preservar snapshot de rulesets e plano de rollback, mantendo `Delivery V2 gate`, PR obrigatoria e bloqueios de exclusao/force-push. Esta PR nao altera rulesets, nao faz merge e nao encerra a #714.

**Compatibilidade A-76312:** a coleta de procedencia linear do GitHub e executada somente quando
o parecer seleciona explicitamente `github-implementation-provenance`. Um parecer v1
com duas referencias reais de sessao segue validado pelo contrato original, sem
exigir linearidade da PR. Para a alternativa GitHub, a cadeia e autenticada no
inicio e novamente antes da publicacao do Check Run; merges e tampering continuam
bloqueados por falha fechada. Os testes de integracao exercitam o fluxo completo.

## Correcoes da auditoria A-763-03 a A-763-07 (05/11/2026)

- **A-763-03:** referencia da PR atualizada para `Refs #762;`, sem relaxar o parser canonico.
- **A-763-04:** a criacao de Check Run bloqueante antecede as leituras faliveis de historico, preservando revogacao fail-closed.
- **A-763-05:** `Delivery audit workspace` contempla PRs com destino `develop` ou `main`, preservando restricao de base e evidencias exact-SHA.
- **A-763-06:** oito artefatos criticos obrigatorios e distintos, hashes e tamanho logico comprovados, JSON versionado e vinculos com issue, base e HEAD material.
- **A-763-07:** conteudo gzip e descomprimido sob limite antes de alocacao excessiva; entrada malformada e rejeitada.

Os testes cobrem controles negativos de watermark, base de destino, aliases e JSON falso, drift de identidade e expansao gzip. A politica permanece `mode=disabled`: codigo candidato nao substitui auditoria independente nem ativa checks ou rulesets nas branches protegidas. A ativacao M2 continua dependente de instalacao confiavel e ensaios reais.

## Remediação A-763-08..11 (05/11/2026)

- **A-763-08:** o coletor passa a exigir o run mais recente, recusando evidência anterior se o último run falhou, foi cancelado ou continua em execução.
- **A-763-09:** certificado com hashes autodeclarados não autoriza aprovação. Um novo workflow somente-leitura valida o certificado com código da base protegida e a Skill oficial pinada. O consumidor autentica run, job, PR, SHA e digest do artifact, exigindo bytes de workflow/código idênticos na base, default e HEAD.
- **A-763-11:** extraído o módulo de verificação de artefatos e filho result-only; os arquivos de produção permanecem dentro do limite de 300 linhas de `CODE-GROWTH-001`.
- **A-763-10:** a certificação própria da issue #762 depende da instalação real do produtor confiável. O handoff herdado de #728 não é aceito; não fabricar prova ou approval. O workflow novo falha fechado antes do bootstrap.

A política permanece `mode=disabled`, PR draft. Não houve merge, ativação, alteração de rulesets ou aprovação independente. Testes mockados não substituem ensaios M2 reais.

A evidência JUnit executa agora os testes Python de governança e os testes visuais
sem privilégios de escrita, reunindo apenas suites realmente concluídas com sucesso.
O verificador reage ao término do workflow de proveniência, sem tornar o check
de CI ou o artifact uma aprovação independente.

O check de contrato executa o verificador oficial `CODE-GROWTH-001` no SHA
material exato, com politica da base protegida, e anexa o JSON emitido pelo
runner como artifact, sem forjar certificado de handoff.

## Identidade obrigatoria da CI tecnica — reforco posterior (#762)

O verificador em `scripts/session_review_evidence.py` nao aceita mais um workflow tecnico verde apenas por nome e SHA. Cada run elegivel precisa estar no inventario completo autenticado de GitHub Actions (`total_count` exato), pertencer a mesma PR, ao mesmo `base.sha` e ao mesmo `head.sha`, alem de corresponder ao workflow imutavel esperado. O run mais recente **da PR correta** deve terminar em `completed/success`. Runs de outra PR com o mesmo commit, inventarios truncados e bases antigas sao rejeitados. Os testes adversariais direcionados elevaram a suite local de 112 para 121 casos aprovados no commit `429e96bd944120c24b58cfa03299da1a93bafd9b`.

A verificacao local nao e CI certificada no SHA publicado posterior, nem instalacao M2. Politica permanece `mode=disabled`; produtores confiaveis, certificado proprio, ensaios operacionais reais e revisao em contexto distinto continuam condicionados ao bootstrap autorizado em bases protegidas. Nenhum check de aprovacao foi habilitado por essa mudanca.

## Adoção prospectiva de certificado por entrega (#762 / #350)

Pin de preparação: `crgasparoto-br/skill@62ee7ae7c0d3c58c63304cfbc83805b1a18e8a22`.
A política protegida de base e default pode, após instalação e autorização próprias,
selecionar explicitamente `handoff_layout.profile=issue-delivery-v1` e os pares
`targets` de `issue` e `pull_request`. A política presente não é alterada.
O certificado selecionado e todos os membros são lidos apenas no namespace
`.audit/entregar-issue/handoffs/issue-N/pr-P/`, com árvore regular, hash e
inventário result-only exatos. Ausência ou divergência bloqueia, sem consultar
o singleton. A fase histórica continua usando o contrato existente; não mover,
reescrever, atribuir ou recertificar os registros da PR #809.

O coletor, produtor e verificador usam a mesma decisão protegida; o produtor
revalida o checkout e o pin da Skill, e os bytes de cada membro contra Git antes
do validador oficial. O workflow candidato separa coleta não privilegiada e binder em runners
distintos: apenas o JUnit de run/tentativa/HEAD exatos é transportado, com
digest obrigatório, sem extração automática e inventário de um único membro.
O binder executa somente código da base protegida, com as permissões de leitura
já existentes; deriva o perfil pela política e lê o certificado de Git.
A política protegida vigente não seleciona nenhum alvo scoped. A instalação
administrativa regular e a seleção explícita futura continuam separadas.
Se a API de leitura ou a base confiável não suportar o novo transporte,
o binder deve falhar fechado, sem aumentar permissões ou alegar certidão.

O perfil scoped da Skill aceita fase final sem rejeição anterior, replay ou
bootstrap. Isto não invalida nem suprime rejeições de #762; qualquer entrega
que dependa desse histórico permanece bloqueada até uma solução autorizada
compatível. M1/M2, atestação independente e encerramento de #762 não são
inferidos de testes locais ou da instalação.

A instalação deste recorte segue o bootstrap administrativo do ADR 0019:
decisão específica externa para o HEAD exato, CI obrigatório e parecer técnico
separado, integração regular em `develop` e promoção regular para `main`, com
read-back dos mesmos bytes confiáveis. O candidato não pode autorizar a própria
instalação, e as falhas por ausência de certificado/autoridade permanecem
falhas. Esta descrição não aprova o merge nem dispensa os gates vigentes.
A PR de instalação não deve ser usada como ensaio operacional M2; o alvo
prospectivo elegível é decisão separada, sem apagar nenhuma rejeição anterior.

## Classificação de release — correção prospectiva #804

O certificado de issue e o handoff de release são escopos distintos (Skill
fixada, `docs/RELEASE.md` e `config/release-handoff.json`). Uma PR de issue,
inclusive a própria correção #804, continua sujeita ao certificado próprio e
a todos os controles vigentes. A autorização de preparar a correção não
autoriza sua própria avaliação, seleção de alvo M2 ou alteração de política.

Somente uma promoção real `develop` → `main` no mesmo repositório, com os
tips protegidos autenticados, identidade da PR, prévia de dois pais exatos
e árvore de promoção idêntica à de develop, inventário integral de commits,
PRs integradas, issues e delta de árvores, pode ser classificada como release.
Ref, título ou descrição isolados não provam essa classificação. Inventário
incompleto, ausência de delta material, identidade alterada ou fontes do
roteamento diferentes nas bases e no executor bloqueiam. Uma alteração ainda
não instalada do próprio verificador não pode autorizar sua promoção.

Os produtores existentes não criam certificado de issue, recibo de sessão
ou aprovação para uma release. A rota de release permanece explicitamente
bloqueada enquanto não houver handoff próprio com parecer autenticado.
O diagnóstico do verificador reaproveita o inventário e CI oficial exata
(Repository CI, Delivery audit workspace, Chrome quando aplicável e os
gates obrigatórios), sem retirar as etapas da CI. Quando esses dados estão
disponíveis, imprime os cinco itens do contrato oficial como insumo
`PENDING, NOT READY`; não produz atestação de issue. Um job anterior à
conclusão dos checks pode bloquear antes de produzir o insumo; ele não é
um gate positivo de release e não se reexecuta teste terminal para apenas
preencher esse relatório.

Para a decisão externa de uma release genuína, conferir novamente a PR,
HEAD/base/prévia, inventário completo, logs da prévia e resultados oficiais,
parecer técnico de sessão independente e autorização de merge. Consolidar
os cinco itens oficiais em evidência própria e executar o
`scripts/release_handoff.py` da Skill fixada com os SHAs exatos; verificar
a procedência de cada item antes da decisão. O validador confere a declaração,
não autentica o parecer por si e não concede autoridade de publicação.
Não tratar `approved` preenchido pelo implementador como revisão independente.
Não há novo workflow ou protocolo de assinatura, nem aprovação automática;
Delivery V2 e todos os checks obrigatórios permanecem inalterados.

As falhas históricas de #803/#805 e da instalação administrativa #822
continuam falhas, sem certificação retroativa. A separação futura não encerra
a #804 por si só, não ativa revisão de sessão obrigatória e não homologa M2.
