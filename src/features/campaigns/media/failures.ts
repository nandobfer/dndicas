/**
 * Por que uma geração de imagem falhou (DND-156). Sai da fase em que o trabalho estava, nunca da mensagem do provedor.
 * `limit`: limite de uso ou plano do provedor; `provider`: provedor ou rede, inclusive sem resposta no prazo; `config`: gerador
 * desligado, sem chave ou trocado; `local`: acesso, referência ou armazenamento; `interrupted`: o processo caiu.
 */
export const IMAGE_CAUSES = ["limit", "provider", "config", "local", "interrupted"] as const
export type ImageCause = (typeof IMAGE_CAUSES)[number]

const CHARGED = "A chamada pode ter sido cobrada."
/** `counts`: o pedido chegou a sair. Sem causa: falha anterior ao DND-156. */
export function imageFailureText({ cause, counts }: { cause?: ImageCause; counts?: boolean }): string {
    if (cause === "limit") return "O provedor de imagens recusou por limite de uso ou plano. Tente novamente mais tarde."
    if (cause === "provider") return `O provedor de imagens falhou ou não respondeu a tempo. ${CHARGED} Tente novamente mais tarde.`
    if (cause === "config") return "O gerador de imagens está indisponível ou mudou. Nada foi enviado. Tente novamente ou avise o administrador."
    if (cause === "interrupted") return `A geração foi interrompida${counts ? ` depois do envio. ${CHARGED}` : " antes do envio."} Tente novamente se quiser.`
    if (cause === "local" && counts) return `A imagem não pôde ser guardada depois do envio ao provedor. ${CHARGED}`
    return "Falhou. Revise as referências e tente novamente."
}
