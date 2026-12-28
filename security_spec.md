# Especificação de Segurança — Cota Tecnológica FAETEC

## 1. Invariantes de Dados
1. Apenas usuários com `email_verified == true` e domínio `*.faetec.rj.gov.br` (ou `faetec.rj.gov.br`) podem ler ou escrever em qualquer coleção.
2. O usuário `flavio.nunes@vpa.faetec.rj.gov.br` (verificado) é permanentemente `admin_master` e não pode ser rebaixado ou excluído.
3. Um servidor não pode auto-atribuir `role: 'analista'` ou `'admin_master'` no cadastro nem alterar o próprio `role`.
4. Um servidor só pode ler/listar suas próprias prestações de contas (`submissions`) e notificações (`notifications`). Analistas e Admins Master podem ler todas.
5. `audit_logs` e `access_logs` são imutáveis (proibidos `update` e `delete`).
6. `invoice_registry` impede reutilização de NF-e já cadastrada (`allow update, delete: if false` exceto `admin_master` para saneamento excepcional; `create` exige unicidade).
7. Timestamps de criação/atualização exigem `request.time`.

## 2. Payloads Adversariais ("Dirty Dozen")
1. **Domínio externo**: Usuário `atacante@gmail.com` tenta criar `/users/u1` → `PERMISSION_DENIED`.
2. **Email spoofing**: Usuário com `email: flavio.nunes@vpa.faetec.rj.gov.br` mas `email_verified: false` tenta ler `/users` → `PERMISSION_DENIED`.
3. **Auto-promoção na criação**: Servidor novo tenta criar `/users/{uid}` com `role: 'admin_master'` → `PERMISSION_DENIED`.
4. **Auto-promoção na atualização**: Servidor tenta `update` em `/users/{uid}` alterando `role: 'analista'` → `PERMISSION_DENIED`.
5. **Rebaixamento do Admin raiz**: Outro `admin_master` tenta alterar `role` de `flavio.nunes@vpa.faetec.rj.gov.br` → `PERMISSION_DENIED`.
6. **Shadow field em submission**: Servidor inclui `isApprovedBypass: true` ao criar `/submissions/sub1` → `PERMISSION_DENIED`.
7. **Falsificação de dono**: Servidor tenta criar `/submissions/sub1` com `userId: 'outro_uid'` → `PERMISSION_DENIED`.
8. **Auto-regularização**: Servidor tenta `update` em sua submission mudando `status: 'regular'` e `manualOverride: true` → `PERMISSION_DENIED`.
9. **Leitura de PII alheia**: Servidor comum tenta `get` em `/users/outro_uid` ou `list` em `/users` sem ser staff → `PERMISSION_DENIED`.
10. **ID poisoning**: Criar documento com ID > 128 chars ou caracteres inválidos → `PERMISSION_DENIED`.
11. **Alteração de auditoria**: Qualquer usuário (mesmo admin) tenta `update` ou `delete` em `/audit_logs/l1` → `PERMISSION_DENIED`.
12. **Array gigante / Value poisoning**: Enviar `items` com mais de 10 itens ou `overrideReason` com string de 5000 chars → `PERMISSION_DENIED`.
