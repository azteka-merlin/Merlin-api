# Avisos de vencimento interrompidos — 22/11/2026

## Evidências

Desde 18/11 foram encontrados 25 agendamentos afetados em 13 licenças: 19 sem
registro e seis tentativas pendentes sem conclusão. Os logs da Cloudflare
registraram `exceededMemory` nas execuções de 18/11 às 19h e 21/11 às 09h,
horários de Brasília. Não foi uma confirmação de rejeição pelo provedor.

A limpeza horária compartilhava a execução com os e-mails e lia manifestos
legados completos. Entre os candidatos havia um JSON de aproximadamente 47 MB,
cuja desserialização e cópias podiam ultrapassar a memória do Worker.

## Correção

- Limpeza em cron próprio `0 3 * * *`: diariamente à 00h de Brasília.
- Avisos de cobrança em `0 12,22 * * *`: 09h e 19h de Brasília, sem iniciar
  manutenção de jogos. O cron por minuto não dispara novamente os avisos.
- Botão **Limpar versões antigas** no Baixe e Jogue do Admin, protegido pela
  sessão/CSRF existentes, auditoria e lease compartilhado com a rotina diária.
- Limpeza automática adia manifestos ou baselines legados acima de 2 MiB.
  Referências são conferidas antes de colocar uma versão no estado de exclusão.
  Isso preserva os dados; a leitura particionada de todos os legados grandes
  continua sendo necessária para permitir a remoção desses pacotes no futuro.
- Monitor a cada cinco minutos: falhas explícitas geram alerta; ausência de
  registro ou pendência recebe tolerância de dez minutos após o horário previsto.
  O alerta é deduplicado, pode usar o push já configurado e registra somente IDs
  técnicos e contagens. Aceite do provedor não comprova entrega na caixa de entrada.

## Reprocessamento

O plano operacional fica no R2 protegido, em
`_maintenance/production/billing-email-recovery.json`, e contém apenas IDs,
versões dos vencimentos, horários e resultados. O cron processa até cinco
licenças por execução, com lease e checkpoint após cada resultado.

Agendamentos atrasados são agrupados por licença. Antes de enviar, são conferidos
pagamento, renovação automática, destinatário, vencimento, janela do aviso e
aceites anteriores. Tentativas incertas não são reenviadas automaticamente.
Conteúdo pode ser atualizado somente quando o registro comprova que nenhum
provedor começou o envio; as demais verificações de idempotência continuam ativas.
Tentativas antigas interrompidas são encerradas com motivo, sem marcar como
entregue uma mensagem que não recebeu confirmação.

Os testes usam exclusivamente dados sintéticos. Não há migração de esquema.

## Resultado da operação

Publicado e verificado em staging e produção em 22/11/2026. Versão de produção:
df387065-eb11-467a-8400-0448a3d16880. As três expressões de cron foram confirmadas
no resultado do deploy. Rotas de saúde/autenticação e hashes dos quatro assets
publicados foram conferidos; a limpeza rejeita chamadas sem sessão com HTTP 401.

O plano processou as 13 licenças: seis envios aceitos pelo Brevo, seis avisos fora
da janela e um já coberto por envio posterior. Não houve falha nova nem tentativa
incerta pendente no plano. O incidente agregado foi resolvido automaticamente.
As tentativas antigas sem aceite continuam no histórico como falhas explicadas.
Aceite pelo provedor não significa confirmação de entrega na caixa de entrada.

Validação: 656 testes Vitest e 24 testes Node da API; 47 testes e build do Admin;
typecheck; hooks de deploy com 33 testes de fix-import e 63 testes Premium. Dados
de testes sintéticos, sem migrations. Comandos: npm test, npm run typecheck,
npm run verify (Admin), npm run deploy-stage:panel e npm run deploy (API).

## Inventário de versões antigas

Leitura dos índices de 16 versões retiradas, sem baixar os binários dos jogos:
1.831.288 referências a arquivos lógicos e 1.590 objetos de dados distintos no R2,
somando 429.395.370.613 bytes (399,9 GiB). Nenhuma contagem ou tamanho desconhecido.
Dez versões têm proteção de legado. Os números podem incluir arquivos presentes
em outras versões e objetos compartilhados com versões atuais: não equivalem ao
espaço recuperável. O inventário não removeu dados de produção.

## Complemento autorizado: avisos vencidos fora da janela

Em 22/11 o operador autorizou avisar também quem continuava vencido, sem renovação
paga ou automática ativa e sem aviso posterior cobrindo o caso. Foi adicionada
uma opção exclusiva dos planos privados de recuperação para avisos de acesso
vencido de até sete dias. A janela do cron automático permanece em D+1 e D+2.
Pagamento, renovação, destinatário, vencimento e idempotência continuam conferidos
na execução. O conteúdo usa o número atual de dias desde o vencimento.

A agenda reconhece um aceite posterior de lembrete ou acesso vencido para o mesmo
vencimento e apresenta o horário anterior como "Coberto por outro envio", com a
data e hora desse aceite. Uma tentativa antiga continua no histórico original;
não é convertida em um envio fictício. Vencimentos diferentes não cobrem um ao outro.

Os seis itens adicionais foram enviados e aceitos pelo Brevo, totalizando 12 envios
aceitos nos dois planos de recuperação. Nenhuma falha nova. Validação desta etapa:
664 testes Vitest e 24 testes Node da API, 47 testes e build do Admin, typecheck,
hooks de deploy e conferência de rotas/assets em staging e produção. Versão de
produção: 804fb606-f021-49c7-8147-1b5695c0a69b.
