/** Próxima ação útil do mestre (DND-124): vale a primeira regra que se aplica. Módulo puro. */
export const NEXT_ACTIONS = {
    invite: { title: "Convide os jogadores", text: "A campanha ainda não tem ninguém além de você.", action: "Convidar" },
    review: { title: "Revise a última sessão", text: "A análise está pronta e espera a sua conferência.", action: "Abrir análise" },
    state: { title: "Atualize a situação atual", text: "Houve uma sessão depois da última vez que você descreveu onde o grupo está.", action: "Atualizar situação" },
    publish: { title: "Publique a situação atual", text: "Há mudanças nela que os jogadores ainda não receberam.", action: "Abrir situação" },
    scene: { title: "Crie a primeira cena", text: "A mesa precisa de uma cena para receber o grupo.", action: "Abrir cenas" },
    record: { title: "Registre alguém do seu mundo", text: "Cadastre um NPC, um lugar ou uma facção para começar.", action: "Abrir o mundo" },
    play: { title: "Tudo pronto para jogar", text: "Não há pendências na preparação.", action: "Entrar na mesa" },
} as const
export type NextAction = keyof typeof NEXT_ACTIONS

export interface NextActionInput {
    archived: boolean
    /** Aventura (DND-146): sem jogadores nem partidas, só a preparação conta. */
    adventure?: boolean
    players: number
    /** A análise da última sessão está pronta e nunca foi publicada. */
    review: boolean
    lastSessionAt: number | null
    /** Última edição da situação atual. */
    stateAt: number | null
    /** A situação atual tem mudanças que os jogadores não receberam. */
    stateDirty: boolean
    scenes: number
    records: number
}

export function nextAction(input: NextActionInput): NextAction | null {
    if (input.archived) return null
    if (input.adventure) return !input.scenes ? "scene" : !input.records ? "record" : null
    if (!input.players) return "invite"
    if (input.review) return "review"
    if (input.lastSessionAt !== null && (input.stateAt ?? 0) < input.lastSessionAt) return "state"
    if (input.stateDirty) return "publish"
    if (!input.scenes) return "scene"
    if (!input.records) return "record"
    return "play"
}
