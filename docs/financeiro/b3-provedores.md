# Provedores de pagamentos — estudo preliminar

Consulta em 29/12/2026. Nenhum fornecedor foi contratado ou habilitado. Recursos e condições comerciais precisam de confirmação contratual para o perfil de pessoa física ou jurídica da cliente.

| Provedor | Evidência oficial | Avaliação para Vitalis |
| --- | --- | --- |
| Asaas | https://docs.asaas.com/docs/checkout-asaas · https://docs.asaas.com/docs/sandbox · https://docs.asaas.com/docs/subcontas | Checkout hospedado com Pix e crédito, sandbox e webhooks. Débito online e condições de terminal precisam de confirmação. Subcontas têm requisitos regulatórios e comerciais próprios. |
| Mercado Pago | https://www.mercadopago.com.br/developers/pt/reference/online-payments/checkout-pro-orders/overview · https://www.mercadopago.com.br/developers/pt/docs/split-payments/split-1-1/prerequisites · https://www.mercadopago.com.br/developers/pt/docs/checkout-pro-orders/resources/notifications/webhooks | Checkout Pro, Pix e cartão conforme produto. OAuth por vendedor no modelo marketplace 1:1. Débito e maquininha exigem validação por modalidade e contrato. |
| PagBank | https://developer.pagbank.com.br/docs/checkout · https://developer.pagbank.com.br/docs/primeiros-passos · https://developer.pagbank.com.br/reference/webhooks-checkout | Checkout e links com Pix, crédito e débito segundo a documentação. Connect para plataformas. Confirmar habilitação do débito, integração com terminais e custos. |
| Pagar.me | https://docs.pagar.me/docs/pix-1 · https://docs.pagar.me/docs/webhooks · https://docs.pagar.me/docs/pedidos-com-split · https://docs.pagar.me/docs/o-que-%C3%A9-um-simulador | Pedidos, Pix, cartão, eventos e simuladores. Split restrito a clientes PSP. Validar checkout hospedado, débito e condições comerciais para este caso. |

## Recomendação preliminar

Avaliar Mercado Pago primeiro pela conexão OAuth por vendedor e checkout hospedado. Avaliar PagBank como alternativa pela oferta documentada de débito e Connect. A escolha depende de demonstração em sandbox e confirmação de elegibilidade, taxas e prazos. Asaas pode ser relevante para cobrança e parcelamento. Pagar.me pode ser avaliado quando houver necessidade de marketplace mais complexo.

Não foram confirmadas tarifas numéricas, disponibilidade de débito presencial por API, prazos individuais, política de chargeback ou condições de conta PF/PJ. Solicitar propostas oficiais antes da contratação. Comparar custo por meio e parcela, antecipação, estorno, contestação, suporte, KYC e requisitos PCI DSS/LGPD. Não presumir conformidade automática pelo uso de checkout hospedado.

## Arquitetura proposta

Adaptador por provedor com criarCobranca, consultarCobranca, cancelarCobranca, solicitarEstorno, validarWebhook, processarWebhook, consultarLiquidacao e conciliarPagamento. Credenciais cifradas e isoladas por tenant, autorização explícita do titular, referências externas vinculadas ao consultório. Verificar assinatura e janela temporal do webhook, consultar o recurso no provedor, conferir valor, moeda e identidade, deduplicar eventos persistentes e tratar ordem de chegada. Usar o serviço transacional financeiro para baixas confirmadas com idempotência. Separar autorização, captura, liquidação, taxas, devolução e chargeback. Encaminhar divergências para revisão. Não transmitir diagnóstico ou prontuário.

Propor estrutura aditiva futura para cobranças externas, eventos recebidos e conciliação após aprovação. Não há endpoints de provedor ou webhooks reais nesta etapa.
