type Facts = Record<string, unknown>;

function first(name: string): string {
  return name.split(" ")[0] ?? name;
}

function cob(facts: Facts) {
  return (facts.cobranca as { documento?: string; valor?: string; vencimento?: string; status?: string; descricao?: string } | undefined) ?? {};
}

/**
 * Respostas determinísticas em PT-BR. São a base auditável enviada ao cliente;
 * quando um LLM está configurado ele pode reescrever, mas nunca inventar fatos.
 */
export function getReceiverCopy(params: {
  key: string;
  facts: Facts;
  customerName: string;
  organizationName: string;
}): string {
  const { key, facts, organizationName } = params;
  const nome = first(params.customerName);
  const c = cob(facts);

  switch (key) {
    case "optout":
      return `Entendido, ${nome}. Registrei que você não deseja mais receber mensagens por este canal e não enviaremos novas cobranças por aqui. Se precisar de algo, é só chamar.`;
    case "human":
      return `Claro, ${nome}. Encaminhei sua conversa para um atendente humano — nosso time responde em horário comercial.`;
    case "dispute":
      return `Entendi, ${nome}. Registrei a contestação da cobrança ${c.documento ?? ""} e enviei para análise do nosso time financeiro. Enquanto analisamos, não faremos novas cobranças. Protocolo: ${String(facts.protocolo ?? "—")}.`;
    case "payment_claim":
      return `Obrigado por avisar, ${nome}. Registrei sua informação sobre o pagamento da cobrança ${c.documento ?? ""} (${c.valor ?? ""}) e nossa equipe vai conciliar. Assim que identificarmos o valor, atualizamos o status por aqui. Se puder, envie o comprovante nesta conversa.`;
    case "second_copy": {
      const link = facts.link ? String(facts.link) : null;
      return link
        ? `Claro, ${nome}! Segue o link atualizado da cobrança ${c.documento ?? ""} (${c.valor ?? ""}, vencimento ${c.vencimento ?? ""}): ${link}`
        : `Consigo gerar a segunda via da cobrança ${c.documento ?? ""}, mas o link não ficou disponível agora. Já pedi apoio ao time financeiro e retorno por aqui.`;
    }
    case "payment_link": {
      const link = facts.link ? String(facts.link) : null;
      return link
        ? `Claro, ${nome}! Aqui está o link para pagamento via Pix da cobrança ${c.documento ?? ""}: ${link} — valor ${c.valor ?? ""}. Qualquer dúvida, me avise.`
        : `O link de pagamento da cobrança ${c.documento ?? ""} não ficou disponível agora. Encaminhei ao time financeiro e retorno por aqui.`;
    }
    case "promise": {
      const p = facts.promessa as { valor?: string; data?: string } | undefined;
      return `Combinado, ${nome}! Registrei a promessa de pagamento de ${p?.valor ?? c.valor ?? ""} para ${p?.data ?? ""}. Vou acompanhar e, se necessário, falo com você nessa data.`;
    }
    case "promise_error":
      return `Não consegui registrar essa solicitação agora (${String(facts.motivo ?? "dados inválidos")}). Pode me confirmar a data e o valor?`;
    case "ask_date":
      return `Sem problemas, ${nome}. Para qual data você consegue pagar? Pode responder algo como "sexta que vem" ou "15/12".`;
    case "ask_installments": {
      const r = facts.regras as { maxInstallments?: number; minInstallmentAmount?: number } | undefined;
      return `Consigo avaliar parcelamento em até ${r?.maxInstallments ?? 3}x, com parcela mínima de R$ ${Number(r?.minInstallmentAmount ?? 50).toFixed(2)}. Em quantas vezes você gostaria de dividir?`;
    }
    case "ask_discount": {
      const r = facts.regras as { maxDiscountPercent?: number } | undefined;
      return `Posso avaliar descontos de até ${r?.maxDiscountPercent ?? 10}% dentro da política da ${organizationName}. Qual percentual você gostaria de propor?`;
    }
    case "extension_offer": {
      const p = facts.proposta as { dias?: number; novaData?: string } | undefined;
      return `Consigo prorrogar o vencimento em ${p?.dias ?? 0} dia(s), ficando para ${p?.novaData ?? ""}. Se estiver de acordo, é só confirmar que eu registro o acordo.`;
    }
    case "extension_approval": {
      const p = facts.proposta as { novaData?: string } | undefined;
      return `Sua solicitação de prorrogação para ${p?.novaData ?? ""} está fora do limite automático. Enviei para aprovação do time financeiro e retorno por aqui.`;
    }
    case "installments_offer": {
      const p = facts.parcelamento as { parcelas?: number; valorParcela?: string; primeiraParcela?: string } | undefined;
      return `Consigo parcelar em ${p?.parcelas ?? 0}x de ${p?.valorParcela ?? ""}, com a 1ª parcela em ${p?.primeiraParcela ?? ""}. Se estiver de acordo, é só confirmar que eu registro o acordo.`;
    }
    case "installments_approval": {
      const p = facts.parcelamento as { parcelas?: number } | undefined;
      return `Seu pedido de parcelamento em ${p?.parcelas ?? 0}x está fora da política automática. Enviei para aprovação do time financeiro e retorno por aqui.`;
    }
    case "discount_offer": {
      const d = facts.desconto as { percentual?: number; novoValor?: string } | undefined;
      return `Consigo aplicar ${d?.percentual ?? 0}% de desconto: o valor fica ${d?.novoValor ?? ""}. Quer seguir assim?`;
    }
    case "discount_approval": {
      const d = facts.desconto as { percentual?: number } | undefined;
      return `Seu pedido de desconto de ${d?.percentual ?? 0}% está acima do limite automático. Enviei para aprovação do time financeiro e retorno por aqui.`;
    }
    case "negotiation_accepted": {
      const a = facts.acordo as { tipo?: string } | undefined;
      const tipo = a?.tipo === "INSTALLMENT" ? "o parcelamento" : a?.tipo === "DISCOUNT" ? "o desconto" : "a prorrogação";
      return `Perfeito, ${nome}! Registrei o aceite de ${tipo} e a(s) promessa(s) de pagamento. Vou acompanhar por aqui.`;
    }
    case "greeting":
      return `Olá, ${nome}! Sou o assistente virtual da ${organizationName}. Você tem a cobrança ${c.documento ?? ""} de ${c.valor ?? ""}, com vencimento em ${c.vencimento ?? ""}. Como posso ajudar?`;
    case "amount":
      return `A cobrança ${c.documento ?? ""} está no valor de ${c.valor ?? ""}, com vencimento em ${c.vencimento ?? ""} (status atual: ${c.status ?? ""}). Se precisar do link de pagamento ou de segunda via, me avise.`;
    case "origin":
      return `A cobrança ${c.documento ?? ""} refere-se a "${c.descricao ?? "serviços prestados"}", emitida pela ${organizationName}. Valor: ${c.valor ?? ""}, vencimento ${c.vencimento ?? ""}. Se não reconhecer essa dívida, me avise que encaminho para análise.`;
    case "info":
      return `Sobre a cobrança ${c.documento ?? ""} de ${c.valor ?? ""} (vencimento ${c.vencimento ?? ""}), posso enviar segunda via, link de pagamento, registrar uma promessa ou avaliar desconto e parcelamento. O que você prefere?`;
    case "no_receivable":
    default:
      return `Não encontrei cobranças em aberto no seu nome, ${nome}. Se puder me informar o número do documento ou CPF/CNPJ, verifico novamente.`;
  }
}
