# ADR 0019 - Revisao por sessao atestada em projeto de operador unico

**Status:** Garantia prospectiva aprovada em 10/11/2026; verificacao operacional M2 ainda pendente.
**Issues:** #762, #714; PR #760; epica #702.

## Decisao vigente (10/11/2026)

O responsavel autorizou expressamente a **substituicao prospectiva** da certificacao retroativa da PR #713 por auditoria integral da referencia ja integrada e da PR #760 no SHA material/certificado exatos. Foi aceita a garantia de operador unico `operator-attested-session-review`, com `third_party_identity_proven=false` e `separate-context-declared-not-cryptographically-proven`. Isso **nao** reescreve a historia da #713, nao alega segundo auditor e nao dispensa uma conversa revisora distinta com parecer autenticado. Decisao documentada na issue #762 e #714 em 10/11/2026.

Bootstrap administrativo de fontes confiaveis na `main` foi separado em [PR #781](https://github.com/crgasparoto-br/SolverFin/pull/781) e [PR #780](https://github.com/crgasparoto-br/SolverFin/pull/780), ambas integradas. Os 22 blobs normativos/codigo/workflows/testes de revisao foram relidos via GitHub e correspondem byte a byte entre `main` e `develop`. Nenhuma alteracao financeira nem enfraquecimento do `Delivery V2 gate`.

A mudanca da politica para `mode=enabled` representa somente **opt-in de avaliacao**, nao aprovacao. O verificador continua fail-closed quando faltam certificado `critical`, testes JUnit reais, evidencia, comentario de uma conversa revisora distinta, politica igual em ambas as bases ou fonte trusted. O check de revisao so pode virar obrigatorio com ensaios autenticados de sucesso, rejeicao e revogacao, validacao exact-SHA e read-back da protecao de `develop` e `main`. Sem essas provas, #762 e #714 permanecem abertas. O estado da PR #760 mudou conforme a secao pos-merge abaixo.

O restante deste ADR preserva as restricoes e o planejamento historico de bootstrap. O registro datado acima e a fonte vigente para decisoes que ja ocorreram; afirmacoes abaixo sobre codigo ainda nao instalado referem-se ao estado anterior a 10/11/2026.

## Proposta prospectiva: auditoria técnica na migração do exportador (#816)

Esta seção é uma proposta de escopo exclusivo e não autoriza a própria PR documental, nem muda por si só a regra em vigor. Só poderá ser usada depois do aceite específico do responsável e da publicação formal na base protegida `develop`. A PR #815 continua sujeita à regra vigente até lá.

Para a migração da referência móvel de Skills do exportador em `develop`, a decisão proposta é usar auditoria técnica independente em leitura, conforme a Skill central, em vez de exigir certificado do ensaio de revisão por sessão. O revisor deve verificar a issue e seus critérios de aceite, o diff, o risco de regressão e o CI oficial na revisão efetiva. Este recorte não é parte do ensaio histórico #714/#762 e não altera seus resultados, obrigações ou evidências.

Critérios mínimos, cumulativos:

- Manter o check obrigatório `Delivery V2 gate`, na classificação aplicável (CRITICAL para o workflow exportador), com sucesso explícito e emissor registrado na proteção efetiva.
- Verificar na origem o evento, workflow, tentativa, HEAD, base corrente e prévia exata. Registrar os testes executados e as limitações; não contar etapas puladas nem reaproveitar prova de revisão anterior.
- Conferir no exportador o checkout de `skill/main`, SHA efetivamente resolvido, manifesto, identidade do pacote e restauração. Exportação bem-sucedida não é parecer independente.
- Obter parecer de uma sessão revisora separada, vinculado à issue, PR e revisão verificadas. Preservar achados, recusar evidência divergente e exigir decisão de merge do responsável.

A rejeição do certificado de outro alvo permanece correta e não será convertida em sucesso nem suprimida. Esta proposta não altera workflows, permissões, proteções ou controles funcionais. Não permite que uma PR aplique sua própria mudança de política, nem estende a decisão a outras PRs, à `main`, a releases ou a deploy. Se a regra vigente exigir outro controle para a adoção, registrar a pendência sem contornar o gate.

## Decisão prospectiva aprovada em 02/01/2027: revisão técnica independente somente #718/#827

A proprietária autorizou especificamente em 02/01/2027 09h12 BRT a adoção prospectiva do fluxo simplificado da [Skill #327](https://github.com/crgasparoto-br/skill/issues/327) para a issue #718 e a PR #827 de `crgasparoto-br/SolverFin`, exclusivamente com destino a `develop`; a [decisão está registrada na PR #827](https://github.com/crgasparoto-br/SolverFin/pull/827#issuecomment-8306561696). A implementação restrita do seletor também foi autorizada em 02/01/2027 10h08 BRT ([registro específico](https://github.com/crgasparoto-br/SolverFin/pull/827#issuecomment-8307570082)); a vigência permanece condicionada à instalação confiável. Este recorte não é o ensaio de operador único/M2 da #762, não encerra a #714 e não autoriza releases, deploys ou mudança de pin, permissões ou proteções; a autorização de implementação é limitada aos scripts, política, testes e dois workflows legados de evidência/proveniência necessários à seleção.

**Vigência condicionada:** a decisão normativa não autoriza esta própria mudança, não modifica por si só a seleção implementada e não produz aprovação. Antes de aplicá-la à #827, a regra exact-target deve ser instalada e verificada nas fontes confiáveis conforme as autorizações específicas aplicáveis. Até a confirmação operacional de seleção e dos controles de segurança, continuam vigentes os bloqueios atuais; não promover Ready nem integrar a #827 com base nesta seção. O modo global de sessão permanece habilitado para os demais alvos.

Depois da instalação legítima, o fluxo aplicável somente a essa entrega é o seguinte, com critérios cumulativos:

- Preservar o `Delivery V2 gate` obrigatório, sua classificação CRITICAL, os controles atuais de CI técnico, o emissor autenticado e as proteções de PR, sem bypass.
- Conferir na origem a identidade do repositório, issue/PR, evento, workflow, tentativa, base, HEAD material e prévia de merge atuais. Verificar a evidência original autenticada (incluindo logs de SSR, testes efetivamente executados e artefatos Chrome quando pertinentes), os manifestos e os hashes, sem reutilização indevida de prova entre entregas.
- Reconciliar individualmente todos os critérios de aceite e invariantes aplicáveis da #718 e os achados históricos, com rastreabilidade para as fontes canônicas e controles positivos, negativos e de regressão pertinentes ao risco. A admissibilidade de evidência não depende indiscriminadamente de três IDs nominais JUnit por obrigação; nenhum registro sintético, etapa pulada ou evidência ausente conta como aprovação.
- Obter parecer técnico independente favorável de contexto revisor separado, em leitura, vinculado à identidade exata e aos critérios aplicáveis. Parecer focal anterior não equivale a aprovação integral; CI verde não é parecer. Preservar todas as rejeições, limitações e evidências anteriores.
- A eventual integração deve seguir as autorizações específicas vigentes, com gates e parecer válidos, e read-back do merge e da validação pós-merge pertinente.

A rejeição do certificado de outra entrega (#809) permanece correta. Somente após a instalação do mecanismo de seleção acima, os controles exclusivos do modelo legado de sessão que não se aplicarem a este recorte poderão ser registrados explicitamente como não aplicáveis, sem sucesso fictício, certificado/recibo transferido, conclusão de M2 ou remoção do histórico. Em caso de divergência de identidade, política, evidência ou fonte confiável, bloquear. Não extrapolar o recorte para #714, #762, M1/M2, outras PRs, outras issues, `main` como alvo de entrega ou releases.

## Homologacao M2 apos a integracao da PR #760

A [PR #760](https://github.com/crgasparoto-br/SolverFin/pull/760) ja foi integrada em `72323bae8a6a920347da6a79164371111ee06e90`. O estado de merge vem da metadata do GitHub; anotacoes anteriores sobre PR aberta sao historicas. O merge, o aceite visual e o CI verde nao constituem recibo de revisao. O [verificador trusted](../../scripts/verify_session_review.py) exige PR aberta e pronta para revisao; o [contrato do parecer](../../scripts/session_review.py) exige conclusao favoravel. Nao tentar obter aprovacao retroativa na #760, reabrir a #713, fabricar recibo nem reexecutar os checks terminais desses SHAs.

### Fase documental da PR #813 (06/12/2026)

A [decisao de escopo da #762](https://github.com/crgasparoto-br/SolverFin/issues/762#issuecomment-7465233534) permite certificar somente o roteiro documental. O dossie da #813 vincula fonte canonica, CI e artefatos ao SHA exato; o certificado documental nao e recibo do ensaio nem aprovacao independente.

O ensaio operacional permanece obrigatorio antes do encerramento da #762 ou da #714. Uma PR elegivel, identificada no registro do ensaio, deve ter revisao em sessao separada, recibo autenticado, controles reais de sucesso, recusa e revogacao e read-back das protecoes. A fase documental nao muda os rulesets nem dispensa `Delivery V2 gate`. A #762, a #714 e a epica #702 permanecem abertas.

### Ensaio operacional de recuperacao

1. Usar uma PR real de escopo #762, baseada em `develop`, que trate pendencia verificavel de governanca. Manter separado o alvo do ensaio da baseline integrada da #714 e registrar os dois vinculos. O recibo do ensaio vale somente para a PR, issue, base, material, HEAD e preview efetivamente verificados.
2. Obter CI terminal e o handoff do alvo exato pelo produtor confiavel. Conferir identidade, digest, ZIP neutro, JUnit e cobertura antes da revisao. Quando apenas o ZIP estiver indisponivel, solicitar a coleta neutra oficial para o alvo elegivel; nao rerodar CI terminal para restaurar um ZIP. Nao promover evidencia faltante a aprovada.
3. Conduzir a revisao material em conversa Chat genuinamente separada da implementacao, em leitura, sem reaproveitar narrativas como prova. Um parecer desfavoravel ou inconclusivo permanece no registro e nao se converte em declaracao de aprovacao. Somente apos parecer favoravel, o operador permitido pela [politica](../../.github/session-review-policy.json) deposita `SOLVERIT_SESSION_REVIEW_V1` autenticado na PR, com a referencia real e o exato conjunto de evidencias. Nao incluir credenciais, transcricao privada ou dados financeiros.
4. Registrar o recibo do verificador e o check no HEAD exato; comprovar operacionalmente sucesso, recusa e revogacao pelo fluxo autorizado, com links para runs/checks antes e depois. Se a identidade mudar, revalidar somente o alvo novo; manter a trilha original. Nao considerar sucesso do produtor de evidencia como sucesso do verificador.
5. Somente apos esses ensaios, um administrador autorizado adiciona `Verify session review (exact SHA)` nas protecoes de `develop` e `main`, sem remover `Delivery V2 gate`, PR obrigatoria nem protecoes de exclusao/force-push. Registrar read-back de ambas as regras e conferir atualizacao estrita e bypasses. Mudanca de ruleset e etapa administrativa separada, nao efeito desta documentacao.
6. Manter #714, #762 e #702 abertas ate comprovar seus criterios. Um recibo verde da PR de ensaio nao encerra automaticamente a #714: reconciliar a referencia integrada, as obrigacoes diferidas e a disposicao historica da #713 como `superseded-by-prospective-review`, nao `passed`.

## Contexto

A issue #714 ainda depende da pendencia formal F-714-06. O mantenedor utiliza uma unica conta GitHub, e o GitHub nao admite autoaprovacao da PR. O repositorio oficial crgasparoto-br/skill@develop documenta o modo operator-attested-session-review em docs/WEB_INDEPENDENT_AUDIT.md.

A conta GitHub nao prova identidade de um segundo auditor. O novo modo apenas atesta a separacao de contextos declarada pelo operador; usa `third_party_identity_proven=false` e `separate-context-declared-not-cryptographically-proven`. Nao equivale a assinatura Ed25519 independente.

## Decisao

Adotar esse modo apenas apos homologacao M2. A PR #763 entrega politica `mode=disabled`, contrato oficial de validacao, coletor de fontes neutras, verificador deterministico e workflows de evidencia/Check Run **ainda nao instalados nas branches confiaveis**. Os workflows privilegiados nao executam codigo candidato; a fonte executada pelo verificador vem de `github.workflow_sha` e precisa coincidir byte a byte com `develop` e `main`. O workflow de testes da PR e somente leitura, nao publica aprovacao e somente oferece JUnit/prova para uma revisao semantica posterior. Nenhum check foi habilitado, nenhum ruleset foi mudado e nao ha liberacao de merge. A mudanca futura de garantia de F-714-06 exige decisao registrada e aceite explicito da governanca.

## Fronteira de confianca

- O coletor usa somente dados autenticados do GitHub e executa codigo fixado pela branch default confiavel, nunca pelo HEAD candidato.
- Fonte e identidade sao vinculadas a Git blobs, base, HEAD, preview e handoff `result-only-child`.
- Os testes executados em PR sao nao privilegiados; seu sucesso nao e parecer.
- Comentarios e dados de candidato nao se tornam shell, Python, autoridade de CI ou conclusao do auditor.
- O modo completo precisa conferir cada obrigacao, fontes, JUnit positivo/negativo/regressao e procedencia real de conversa revisora separada.
- Editar/apagar um parecer ou alterar SHA/CI deve revogar a aprovacao; nenhum check deve sobreviver a drift nao revalidado.

## M2 — implementacao versus ativacao

O codigo candidato implementa a leitura confiavel de politica/base/default, comparacao dos bytes dos workflows, inventario Git, autenticacao de commits/preview, certificado `critical`, verificacao de hashes de artefatos e `result-only-child`, CI terminal exata e JUnit com testes distintos. O leitor bloqueia comentario ausente, editado, revogado, falso, stale, usuario indevido, HEAD compartilhado e evidencia/CI alterada; somente publica um Check Run se o parecer passar no contrato oficial. O check e iniciado `in_progress`, antes das leituras mutaveis, e termina `failure` em bloqueios observaveis. Esses controles estao **em PR candidata, nao em operacao**.

Ainda exigidos para ativacao:

1. Revisar independentemente o diff de seguranca da PR #763 e obter o bootstrap administrativo explicito; nao permitir que a propria nova politica autorize seu merge.
2. Integrar bytes exatos de politica, workflows, verificador e testes em `develop` e depois em `main` por release regular autorizada. Enquanto diferirem, a aprovacao falha fechada.
3. Executar ensaios reais de sucesso, falha, edicao, exclusao, revogacao, rebase/base drift, JUnit insuficiente e SHA de duas PRs na infraestrutura GitHub. Testes mockados nao substituem o ensaio.
4. Registrar explicitamente a decisao de garantia de operador unico, habilitar a politica somente nas bases confiaveis e revalidar as regras efetivas: manter PR obrigatoria, `Delivery V2 gate`, proibir force-push/deletion e requerer o novo check `Verify session review (exact SHA)` sem confundir revisao de sessoes com terceiro humano.
5. O plano historico previa recertificar a PR #760 antes do merge. Como ela ja foi integrada, aplicar a homologacao pos-merge descrita acima, sem retroagir o recibo.
6. Encerrar #714 somente apos evidencia formal; manter #702 aberta pelas outras pendencias.

## Consequencias

Esta etapa nao toca runtime financeiro nem reduz seguranca. F-714-06 continua pendente. O modo aprovado futuramente continuara sendo revisao de sessao de operador unico, nao auditoria humana de terceiro.


## Decisão prospectiva de 02/01/2027: rotação pontual para #727/#831

A proprietária autorizou a adoção da Skill #327 **somente para #727/#831 com destino a develop** às 17h01 BRT ([decisão específica](https://github.com/crgasparoto-br/SolverFin/issues/727#issuecomment-8315529121)). Às 17h07 BRT autorizou a instalação pontual em ambas as bases exatas ([autorização técnica](https://github.com/crgasparoto-br/SolverFin/issues/727#issuecomment-8315627690)): main `d2845987f6c8ff11be3551747615ccd3f27defc7`, develop `c1562b29a0e272d1aa1ba86fd9c1293c1a4684b9`. A #718 foi concluída pela #827 integrada; sua autoridade, pareceres, resultados, rejeições e registro histórico permanecem intactos. A decisão rotaciona o seletor único prospectivamente; não reabre nem reclassifica #827, nem transfere certificados, cobertura ou pareceres. A #758 e a OBL011 histórica da #727 permanecem preservadas, sem recertificação retroativa.

A implantação administrativa limita-se aos seis caminhos expressamente autorizados: política de sessão, constante do alvo, dois workflows existentes de evidência/proveniência, testes do seletor e este ADR. Primeiro main por PR administrativa regular, sem promoção de produto; após confirmação da integração, CI e evidência independente, reconciliar develop por integração regular com delta administrativo exato. O fluxo anterior continua vigente para cada outro alvo. Nenhuma mudança de pin, permissões, rulesets, gates, produto, releases ou deploy; nenhuma extensão geral de governança. A própria PR administrativa não pode usar a nova autorização de alvo e não recebe certificado ou recibo fictício. Divergência entre fontes confiáveis continua bloqueante.

Somente depois da instalação e da confirmação byte a byte entre as fontes confiáveis, #831 pode receber a seleção exact-target própria com base develop atualizada legitimamente, HEAD e preview verificados, sem força ou alteração artificial. Devem permanecer cumulativamente o Delivery V2 gate obrigatório, CI técnico autenticado exact-SHA, reconciliação dos cinco critérios próprios e parecer independente favorável, com complementos somente no delta pertinente. O parecer R2 `45ca1fae-295b-5178-a677-de7700c78de5` comprova o recorte técnico examinado, não a implantação nem a decisão de merge. Preservar o resultado desfavorável anterior e a falha Chrome de R1. O check de sessão, quando não aplicável segundo o seletor confiável, é neutral, `review_approved=false`; nunca aprovação, certificado, recibo ou autoridade M2. Sem conclusão da #714, #762 ou M1/M2. A autorização técnica acima não substitui a revisão independente e os gates da instalação nem o read-back posterior da entrega.
