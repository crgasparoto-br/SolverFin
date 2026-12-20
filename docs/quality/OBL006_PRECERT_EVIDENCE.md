# Evidência documental pré-certificado da OBL-006 (#762 / PR #813)

Este coletor estreito registra o resultado nominal ausente da
`test_workflow_never_checkout_candidate_under_writable_token` no material
`4cf414765302742c25b6b5e3c2650651a69f9cc6`. Não substitui certificado,
parecer independente, JUnit de revisão de sessão, verificação Delivery V2 ou
ensaio operacional M2. Não altera verificadores, rulesets ou checks obrigatórios.
Não certifica o dossiê nem prova que o publicador operou.

## Instalação e execução

Integrar por PR regular, com revisão independente sobre o SHA da mudança
e os checks exigidos. O primeiro push após a integração em `develop`
protegida executa a coleta quando a definição ou seu coletor mudou. Não
roda em branches candidatas. O job separado de contrato em pull request
roda somente fixtures em leitura, sem credenciais no teste e sem publicar
artefato de evidência. Se a identidade mudou, a execução falha
sem publicar evidência. Não reaplicar a definição só para disparar CI.

O workflow não faz checkout do candidato, não usa cache nem recebe segredos
de terceiros. Consulta apenas metadados e três blobs de caminhos fixos
no SHA autorizado, com token somente leitura. Os YAMLs do candidato são
dados de entrada. Teste e seus módulos vêm da revisão protegida; o teste
deve ter exatamente os mesmos bytes no SHA candidato. O processo de teste
não recebe token GitHub. O manifesto registra a base e a prévia **atuais**,
não transfere a identidade histórica anterior à instalação.

## Admissão como insumo documental, não como gate

A pessoa ou sessão independente que revisa o dossiê pode conferir este
resultado com os registros originais do GitHub Actions: workflow e coletor
da referência protegida, evento `push`, repositório, run/attempt/job bem-sucedido,
SHA da definição, nome do artefato e digest oficial do ZIP. Deve conferir a
prévia de dois pais e os blobs no manifesto, validar o SHA-256 do XML e
confirmar um único caso com o nome exato, concluído e sem falha ou skip.
Usar o artefato apenas como evidência do controle estrutural: não declarar
passadas as demais cláusulas da OBL-006 ou qualquer etapa de M2.

A coleta padrão posterior ao certificado permanece inalterada. A exclusão
posterior deste coletor é uma alteração separada e revisada. Preservar
antes o ZIP original e sua cadeia de custódia.
