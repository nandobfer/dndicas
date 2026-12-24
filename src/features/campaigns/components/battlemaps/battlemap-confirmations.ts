import { isOpen, type Environment } from "../../battlemaps/environment"

/**
 * Catálogo das confirmações do fluxo de Battlemaps (DND-115): título, consequência, rótulo da ação e variante.
 * Nada aqui usa caixa nativa do navegador; a janela renderiza cada item com o `ConfirmDialog` do sistema.
 */
export type Confirmation = {
    title: string
    description: string
    confirmLabel: string
    variant?: "default" | "destructive"
    items?: string[]
    /** Autorização a mais, ligada por padrão: sem ela, a ação segue do mesmo jeito. */
    option?: string
}
/** Autoriza a única chamada extra da planta (DND-158). */
export const REPAIR_OPTION = "Corrigir automaticamente se a planta vier com erro (até 1 chamada extra, que pode ser cobrada)"

const CHARGE = "A chamada pode gerar cobrança no provedor de IA."
const drawn = (environment?: Environment) =>
    environment === "mixed" ? "o terreno, os caminhos, os obstáculos e a construção acessível" : isOpen(environment) ? "o terreno, os caminhos e os obstáculos, sem salas nem portas," : "salas, paredes e portas"

export const confirmations = {
    /** Descrição do lugar da cena (DND-154). `manual`: há um texto do mestre que a IA vai substituir. `sized`: colunas e linhas ajustadas por ele, que ficam. */
    describe: (manual: boolean, sized = false): Confirmation => ({
        title: "Gerar a descrição do lugar?",
        description: `A IA lê a cena, descreve só o lugar em que ela acontece e sugere o tamanho do mapa. ${CHARGE}${manual ? " O texto que você escreveu será substituído." : ""}${sized ? " As colunas e linhas que você ajustou ficam como estão." : ""}`,
        confirmLabel: "Gerar descrição",
        variant: manual ? "destructive" : "default",
    }),
    stopDescription: (): Confirmation => ({
        title: "Parar a geração?",
        description: "O resultado será descartado e o seu texto fica como está. A chamada já enviada ainda pode ser cobrada.",
        confirmLabel: "Parar geração",
    }),
    useSuggestion: (): Confirmation => ({
        title: "Usar a sugestão da IA?",
        description: "O texto que você escreveu será substituído pela sugestão.",
        confirmLabel: "Usar sugestão",
        variant: "destructive",
    }),
    leaveUnsaved: (reason: string): Confirmation => ({
        title: "Sair sem salvar a descrição?",
        description: `${reason} Se você sair agora, as últimas mudanças se perdem.`,
        confirmLabel: "Sair sem salvar",
        variant: "destructive",
    }),
    plan: (repeat = false, art = false, environment?: Environment): Confirmation => ({
        title: repeat ? "Gerar outra planta?" : "Solicitar a planta?",
        description: `A IA desenha ${drawn(environment)} a partir da descrição. ${CHARGE}${repeat ? " A planta atual será substituída pela nova candidata." : ""}${art ? " A arte atual deixa a candidata e será preciso gerar outra; a versão aprovada continua válida até você aprovar a nova." : ""}`,
        confirmLabel: repeat ? "Gerar outra planta" : "Solicitar planta",
        option: REPAIR_OPTION,
    }),
    image: (repeat = false): Confirmation => ({
        title: repeat ? "Gerar outra arte?" : "Gerar a arte?",
        description: `O Gerador de imagens desenha o mapa sobre a planta aprovada. ${CHARGE}${repeat ? " A arte atual vira candidata a ser substituída." : ""}`,
        confirmLabel: repeat ? "Gerar outra arte" : "Gerar arte",
    }),
    detect: (): Confirmation => ({
        title: "Detectar paredes e portas com IA?",
        description: `A análise visual sugere paredes e portas sobre a imagem enviada. É opcional: você também pode desenhar e aprovar manualmente. ${CHARGE}`,
        confirmLabel: "Detectar com IA",
    }),
    review: (): Confirmation => ({
        title: "Conferir a arte com IA?",
        description: `A análise visual compara a arte com as paredes e aponta divergências. É opcional: você pode aprovar manualmente. ${CHARGE}`,
        confirmLabel: "Conferir com IA",
    }),
    approvePlan: (): Confirmation => ({
        title: "Aprovar a planta?",
        description: "A planta vira a base da arte. Depois de aprovar, gere a arte para continuar.",
        confirmLabel: "Aprovar planta",
    }),
    approve: (stale: boolean, ai: boolean): Confirmation => ({
        title: "Aprovar a revisão?",
        description: stale
            ? "A arte é anterior aos últimos ajustes. Confirme que conferiu a sobreposição antes de aprovar."
            : ai
              ? "As pendências da conferência por IA foram decididas. A versão aprovada pode ser salva na biblioteca de mapas."
              : "Você confere o mapa manualmente, sem análise por IA. A versão aprovada pode ser salva na biblioteca de mapas.",
        confirmLabel: "Aprovar revisão",
    }),
    save: (): Confirmation => ({
        title: "Salvar o mapa?",
        description: "A versão aprovada entra na biblioteca de mapas da campanha. Nada aparece para os jogadores.",
        confirmLabel: "Salvar mapa",
    }),
    discard: (): Confirmation => ({
        title: "Descartar a candidata?",
        description: "As mudanças desde a última versão aprovada serão perdidas e a versão aprovada volta a valer.",
        confirmLabel: "Descartar candidata",
        variant: "destructive",
    }),
    restore: (): Confirmation => ({
        title: "Restaurar o mapa salvo?",
        description: "A versão aprovada atual será perdida e o último mapa salvo volta a valer.",
        confirmLabel: "Restaurar mapa salvo",
        variant: "destructive",
    }),
    leave: (): Confirmation => ({
        title: "Sair sem guardar os ajustes?",
        description: "Os ajustes locais desta janela ainda não foram guardados e serão perdidos.",
        confirmLabel: "Sair e descartar",
        variant: "destructive",
    }),
    server: (revision: number): Confirmation => ({
        title: `Carregar a revisão ${revision} do servidor?`,
        description: "Os ajustes desta janela serão descartados e a revisão do servidor passa a ser editada.",
        confirmLabel: "Carregar revisão",
        variant: "destructive",
    }),
    refresh: (scene: string, revision: number): Confirmation => ({
        title: "Atualizar a base da cena?",
        description: `A revisão ${revision} de ${scene} passa a ser a base da aplicação. Seus ajustes serão mantidos e a cena permanece intacta.`,
        confirmLabel: "Atualizar base",
    }),
    replaceWall: (removed: string[]): Confirmation => ({
        title: "Substituir esta parede e seus vãos?",
        description: removed.length
            ? "Os vãos novos serão comuns, fechados e sem tranca. Estes itens serão removidos:"
            : "Os vãos novos serão comuns, fechados e sem tranca.",
        confirmLabel: "Substituir parede",
        variant: removed.length ? "destructive" : "default",
        items: removed,
    }),
    /**
     * `mapSwap`: a cena usa outra versão de mapa, então mapa e escala privados também são trocados. `summary`: contagens
     * da reconciliação exibidas atrás do diálogo, repetidas aqui para a decisão.
     */
    apply: (
        scene: string | undefined,
        replace: boolean,
        detail: { mapSwap?: boolean; walls?: number; doors?: number; summary?: { added: number; preserved: number; removed: number }; live?: boolean } = {},
    ): Confirmation => {
        const items: string[] = []
        if (replace && detail.mapSwap) items.push(detail.live ? "O mapa e a escala da cena também serão trocados pelos deste battlemap. Os tokens ficam nas mesmas coordenadas: confira o alinhamento." : "O mapa e a escala privados da cena também serão trocados pelos deste battlemap.")
        if (replace && (detail.walls || detail.doors))
            items.push(`Serão substituídas ${detail.walls ?? 0} paredes e ${detail.doors ?? 0} portas ${detail.live ? "da mesa" : "da preparação atual"}.`)
        if (detail.summary)
            items.push(
                `Paredes: ${detail.summary.added} adicionadas, ${detail.summary.preserved} mantidas e ${detail.summary.removed} removidas.`,
            )
        return {
            title: replace ? `Substituir ${detail.live ? "o que está na mesa em" : "a preparação de"} ${scene}?` : scene ? `Aplicar em ${scene}?` : "Aplicar numa cena nova?",
            description: detail.live
                ? "Esta cena está na mesa: o grupo recebe a mudança na hora. Portas secretas continuam escondidas."
                : replace
                  ? "A preparação privada da cena será substituída. Os jogadores só veem quando você ativar a cena."
                  : "O mapa entra como preparação privada da cena. Os jogadores só veem quando você ativar a cena.",
            confirmLabel: replace ? (detail.live ? "Substituir na mesa" : "Substituir preparação") : detail.live ? "Aplicar na mesa" : "Aplicar à cena",
            variant: replace ? "destructive" : "default",
            items: items.length ? items : undefined,
        }
    },
    /** O mapa é “Só mestre” e a cena está na mesa: `reason` é a recusa do servidor, com o nome dele. */
    expose: (reason: string): Confirmation => ({
        title: "Mostrar este mapa aos jogadores?",
        description: reason,
        confirmLabel: "Mostrar aos jogadores",
        variant: "destructive",
    }),
} as const
