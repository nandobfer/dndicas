/** Ferramentas em que a seleção é limpa pela própria troca de modo, sem o usuário desistir do token. */
const SELECTING = new Set(["select", "pan"])

/**
 * Token em nome do qual o participante age depois de uma mudança de seleção.
 * Um único token selecionado passa a agir; vários tokens ou uma seleção limpa na ferramenta
 * de seleção voltam ao padrão (personagem do jogador ou `mestre`). A limpeza causada pela
 * troca para uma ferramenta de desenho, medida ou marcador mantém o token ativo.
 */
export function nextActing(current: string | undefined, tokenIds: string[], mode: string) {
    if (tokenIds.length === 1) return tokenIds[0]
    if (tokenIds.length > 1 || SELECTING.has(mode)) return undefined
    return current
}
