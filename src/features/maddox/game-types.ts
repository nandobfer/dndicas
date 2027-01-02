import type { MaddoxCheckEffectEntry } from "./check-effects"
import type { MaddoxXpProgressDto } from "./campaign-types"
import type { CalcPart } from "@/features/character-sheets/utils/dnd-calculations"
import type { AttributeType, SkillName } from "@/features/character-sheets/types/character-sheet.types"
import type { DiceRollResponse } from "@/features/dice-roller/types"
import type { CombatEconomy, HpBand } from "./combat-rules"
import type { CombatOption } from "./combat-options"
import type { CombatActionStep, CombatPrepChange, CombatPrepSource, IMaddoxCombatReaction } from "./combat-types"
import type {
    MaddoxCampaignStatus,
    MaddoxConditionKey,
    MaddoxReactionTrigger,
    MaddoxCheckKind,
    MaddoxCheckMode,
    MaddoxCheckStatus,
    MaddoxCombatOutcome,
    MaddoxCombatantOutcome,
    MaddoxCombatantSide,
    MaddoxGameMessageKind,
    MaddoxRigorLevel,
    MaddoxReminderStatus,
    MaddoxTurnPhase,
    MaddoxLevelUpStatus,
    MaddoxProgressionMode,
} from "./constants"
import type { LevelUpGains } from "@/features/character-sheets/level-up/level-up-types"

/** DTOs da mesa (Maddox 3). Todos os membros recebem os mesmos dados; `me` é o que muda por usuário. */

export interface MaddoxGameMessageDto {
    id: string
    turnNumber: number
    phase: MaddoxTurnPhase
    kind: MaddoxGameMessageKind
    memberId: string | null
    characterName: string | null
    portraitUrl: string | null
    content: string
    /**
     * Declaração de outro jogador com "Ocultar as ações dos outros" ligado (DND-36): `content` vem vazio e a tela mostra
     * "Fulano declarou sua ação". O autor sempre recebe o próprio texto.
     */
    hiddenAction?: boolean
    /** Fala ou ação de um Personagem Opex (DND-26): a tela mostra o chip "Opex". */
    opex?: boolean
    replyToId: string | null
    /** Nome do dono que pulou o jogador ("não fez nada" registrado por ele). */
    skippedByName: string | null
    /** Resposta do mestre que falhou (Maddox 4): aviso em pt-BR; `content` vem vazio. */
    error: string | null
    /** Teste pedido pelo Maddox (`kind: "check"`, Maddox 5). Pendente só chega ao jogador indicado. */
    check: MaddoxGameCheckDto | null
    /** Card de início ou fim de combate (`kind: "combat"`, Maddox 6) ou a ordem de iniciativa (Maddox 7). */
    combat: MaddoxGameCombatEventDto | null
    /** Combate tático (Maddox 7): ação de um combatente, rolagem avulsa e janela de reação (pendente só para o indicado). */
    combatAction?: MaddoxCombatActionDto | null
    combatRoll?: MaddoxCombatRollDto | null
    combatReaction?: MaddoxCombatReactionDto | null
    /** "Não fez nada" porque o jogador estava offline na própria vez. */
    offlineSkip?: boolean
    /**
     * Imagens da cena (Maddox 10) ligadas à narração ou ao card de fim de combate, na ordem do pedido (a do Maddox e a pedida
     * pelo dono podem dividir a mesma narração). Uma falha nunca aparece no lugar de uma imagem pronta.
     */
    sceneImages?: MaddoxGameSceneImageDto[]
    /** Lembrança injetada por um jogador (`kind: "reminder"`, DND-25): o texto vem em `content`. */
    reminder?: MaddoxReminderDto | null
    /** DND-74: quem escreveu a conversa com o mestre (o nome do usuário, não do personagem). */
    authorName?: string | null
    /** DND-74: linha de resultado do "Conversar com o Mestre". */
    masterFix?: MaddoxMasterFixDto | null
    /** Sugestões de ação da narração para o personagem de quem vê (DND-30); as dos outros nunca chegam. */
    actionOptions?: string[] | null
    /** NPCs Opex cujo agente não respondeu nesta narração (DND-27): só o dono recebe, com o motivo. */
    opexNpcFailures?: { npcName: string; reason: string }[]
    memoryWarning?: boolean
    /** DND-41: card privado "Sua mesa está pronta" (só o dono do personagem o recebe). */
    combatPrep?: MaddoxCombatPrepCardDto | null
    /** Linha de aviso da volta a um turno (DND-44, `kind: "rewind"`). */
    rewindNotice?: { event: "goto" | "resume"; turnNumber: number; originTurn: number } | null
    /** Card "Subida de nível" (`kind: "level-up"`, DND-56): status de cada personagem lido na hora. */
    levelUp?: MaddoxLevelUpCardDto | null
    /** Card de XP (`kind: "experience"`, DND-56). */
    experience?: MaddoxExperienceCardDto | null
    /** Capítulo encerrado (`kind: "chapter"`, DND-56). */
    chapter?: { title: string; summary: string } | null
    /** Balão do descanso (`kind: "rest"`, DND-58). */
    rest?: MaddoxRestDto | null
    /** Pedido de troca depois do descanso (`kind: "rest-request"`, DND-58): o descanso a que pertence. */
    restId?: string | null
    createdAt: string
}

/** Um degrau de subida de nível (personagem e nível), DND-56. */
export interface MaddoxLevelUpStepDto {
    id: string
    characterId: string
    characterName: string
    kind: "human" | "opex"
    fromLevel: number
    toLevel: number
    status: MaddoxLevelUpStatus
    /** O que o personagem ganhou (concluído). */
    gains: LevelUpGains | null
    /** Falha do Personagem Opex: o motivo só para o dono; os demais, a mensagem genérica. */
    error: string | null
    /** O personagem é de quem vê. */
    mine: boolean
    /** Quem vê pode concluir este degrau agora no wizard (o próprio personagem; o dono, o Opex com falha). */
    canComplete: boolean
    /** O dono pode pedir ao Personagem Opex que decida de novo o degrau que falhou ("Tentar de novo"). */
    canRetry: boolean
    sheetId: string | null
}

export interface MaddoxLevelUpCardDto {
    toLevel: number
    reason: string
    source: MaddoxProgressionMode
    entries: MaddoxLevelUpStepDto[]
}

export interface MaddoxExperienceCardDto {
    source: "combat" | "grant"
    reason: string
    total: number
    entries: { characterId: string; characterName: string; amount: number; total: number }[]
    /** DND-70: o combate desta XP. */
    combatId: string | null
    /** DND-70: XP estimada pelo mestre (adversário fora do catálogo). */
    estimated: boolean
    /** DND-70: card de pendência (adversários sem ND; o mestre ainda vai estimar). */
    pending: { name: string; quantity: number }[] | null
}

/** Rolagem de um dado de vida no descanso curto (DND-58). */
export interface MaddoxRestHitDieRollDto {
    roll: DiceRollResponse
    total: number
    healed: number
    hpBefore: number
    hpAfter: number
}

/** Um personagem no balão do descanso (DND-58). `can` vale para quem vê (o jogador dele ou o dono pelo Opex). */
export interface MaddoxRestCharacterDto {
    characterId: string
    name: string
    portraitUrl: string | null
    opex: boolean
    prep: {
        status: "pending" | "running" | "applying" | "ready" | "failed"
        recovered: { label: string; before: string; after: string }[]
        notRecovered: { label: string; reason: string }[]
        skippedCatalog: boolean
        /** Motivo técnico da falha: só o dono da campanha recebe. */
        error: string | null
    }
    hitDice: { status: "none" | "open" | "done" | "declined" | "skipped"; die: string | null; available: number; hp: number; hpMax: number; constitution: number; rolls: MaddoxRestHitDieRollDto[] }
    exchange: { status: "open" | "processing" | "done" | "nothing" | "skipped"; applied: string[]; requests: number }
    /** Personagem Opex cujo agente falhou: o dono responde por ele. */
    answeredBy: "player" | "owner"
    doneReason: "offline" | "left" | "dead" | null
    done: boolean
    can: { roll: boolean; exchange: boolean; retryPrep: boolean }
}

export interface MaddoxRestDto {
    type: "short" | "long"
    status: "interrupted" | "running" | "closed"
    description: string
    interruption: string | null
    characters: MaddoxRestCharacterDto[]
}

/** Quem a mesa espera no descanso aberto (DND-58), para a faixa do turno. */
export interface MaddoxRestWaitDto {
    characterName: string
    parts: ("prep" | "hit-dice" | "exchange")[]
}

/** Situação de uma lembrança: esperando a próxima narração, guardada como memória ou usada só naquela narração. */
export interface MaddoxReminderDto {
    status: MaddoxReminderStatus
    /** DND-74: mensagem do "Conversar com o Mestre" (conversa fora da mesa). Ausente nas lembranças antigas. */
    talk?: boolean
}

/** DND-74: linha de resultado do "Conversar com o Mestre" (`kind: "master-fix"`); o texto vem em `content`. */
export interface MaddoxMasterFixDto {
    kind: "reminder" | "check-update" | "check-cancel"
    /** Lembrança: guardada como memória da campanha ou usada só agora. */
    status?: "saved" | "discarded"
}

/** Imagem gerada pelo Maddox numa cena (Maddox 10). A descrição enviada ao gerador nunca chega à tela. */
export interface MaddoxGameSceneImageDto {
    id: string
    /** `skipped` nunca chega: imagem descartada não aparece. */
    status: "pending" | "generating" | "done" | "failed"
    url: string | null
    caption: string
    /** Rótulo da situação ("Novo local ou cenário"); `null` no pedido manual. */
    situationLabel: string | null
    source: "tool" | "combat-end" | "manual" | "npc-portrait"
    error: string | null
}

/** Botão "Gerar imagem da cena" e "Gerar retrato" (só o dono): pode pedir agora ou por que não. */
export interface MaddoxSceneImageControlDto {
    /** O usuário é o dono (só ele vê os botões). */
    owner: boolean
    canRequest: boolean
    /** Motivo em pt-BR quando não pode pedir. */
    reason: string | null
    /** Há uma imagem manual sendo gerada. */
    generating: boolean
    /** Imagens que ainda cabem no teto das últimas 24 h. */
    remainingToday: number
    /** Imagens automáticas ligadas nesta campanha (chave do dono). */
    campaignEnabled: boolean
    /** Pode pedir retrato de NPC agora (Gerador disponível e teto do dia com folga). */
    canRequestPortrait: boolean
}

/** Adversário ou aliado do combate, como os jogadores o percebem. */
export interface MaddoxCombatantDto {
    name: string
    side: MaddoxCombatantSide
    quantity: number
    condition: string
    outcome: MaddoxCombatantOutcome | null
    /** NPC Opex conhecido dos jogadores (DND-27). */
    opex?: boolean
}

/** Combate em andamento (Maddox 6). Notas do mestre e a cena final nunca chegam à tela. */
export interface MaddoxGameCombatDto {
    id: string
    title: string
    location: string
    startedTurn: number
    masterTurns: number
    combatants: MaddoxCombatantDto[]
    /** Narrativo (Maddox 6) ou tático (Maddox 7). */
    mode?: "narrative" | "tactical"
    /** Ordem de iniciativa, rodada e quem age (combate tático). */
    tactical?: MaddoxTacticalCombatDto | null
}

// ── Combate tático (Maddox 7) ─────────────────────────────────────────────────

/** Posição na ordem de iniciativa, como todos a veem. CA e PV dos adversários ficam com o mestre (só a faixa). */
export interface MaddoxTacticalSlotDto {
    actorKey: string
    kind: "character" | "combatant"
    side: "personagem" | "inimigo" | "aliado"
    name: string
    portraitUrl: string | null
    memberId: string | null
    /** Personagem Opex (DND-26) ou NPC Opex conhecido dos jogadores (DND-27). */
    opex?: boolean
    /** `null` = ainda não rolou. */
    initiative: number | null
    active: boolean
    /**
     * PV dos personagens (o grupo vê). Nos combatentes do mestre, só quando a campanha liga o PV do lado (DND-53:
     * `showEnemyHp`/`showAllyHp`); desligado, `null` e só a faixa.
     */
    hp: { current: number; max: number; temp: number } | null
    /** Faixa de PV dos combatentes do mestre (sempre presente, com ou sem os números). */
    band: HpBand | null
    conditions: { key: MaddoxConditionKey; label: string }[]
    concentration: string | null
    defeated: boolean
    dead: boolean
    stable: boolean
    dying: boolean
    /** DND-41: selo da preparação da mesa (só personagens, enquanto alguma preparação não terminou). */
    prep?: MaddoxCombatPrepSlotDto | null
}

/** Selo da preparação de um personagem: "Aguardando", "Preparando…", "Pronto" ou "Falhou". */
export interface MaddoxCombatPrepSlotDto {
    /** `asking` (DND-51): a preparação espera a resposta do jogador a uma pergunta. */
    status: "waiting" | "preparing" | "asking" | "ready" | "failed"
    /** DND-75: id da preparação (ações do dono sobre a preparação parada). */
    prepId?: string
    /** DND-75: só em "Preparando…": início do job, em ISO (a tela calcula o tempo e o aviso de parada). */
    since?: string | null
    /** DND-78: só em "Pronto": a mesa veio do cache, foi preparada só no que mudou, ou inteira. */
    source?: CombatPrepSource["kind"] | null
}

/** DND-41: estado da preparação da mesa de combate. `failures` (com o motivo) só chega ao dono da campanha. */
export interface MaddoxCombatPreparationDto {
    /** Alguma preparação ainda não terminou (a mesa mostra "O mestre está preparando o combate"). */
    active: boolean
    /** Uma falha travou o combate: o dono decide ("Tentar de novo" ou "Seguir sem preparação"). */
    blocked: boolean
    /** Só para o dono da campanha. */
    failures: { prepId: string; characterName: string; error: string }[]
    /** DND-75: horário do servidor nesta leitura (ISO): a tela corrige o relógio dela ao calcular a preparação parada. */
    serverTime?: string
}

export interface MaddoxTacticalCombatDto {
    phase: "initiative" | "running"
    round: number
    activeKey: string | null
    order: MaddoxTacticalSlotDto[]
    preparation?: MaddoxCombatPreparationDto | null
}

export interface MaddoxCombatActionDto {
    actorKey: string
    actorName: string
    actorKind: "character" | "combatant"
    economy: "action" | "bonus" | "reaction"
    category: string
    label: string
    targets: { actorKey: string; name: string }[]
    spellLevel: number | null
    freeText: string | null
    status: "pending" | "resolved" | "cancelled"
    steps: CombatActionStep[]
    summary: string
    cancellable: boolean
    round: number
    /** Ator é um NPC Opex conhecido dos jogadores (DND-27). */
    opex?: boolean
}

export interface MaddoxCombatRollDto {
    kind: "initiative" | "enemy-initiative" | "death-save" | "concentration" | "save" | "damage"
    status: "pending" | "rolled" | "cancelled"
    reason: string
    dice: string
    mode: "normal" | "advantage" | "disadvantage"
    dc: number | null
    roll: DiceRollResponse | null
    total: number | null
    success: boolean | null
    outcome: string | null
    rolledByName: string | null
    /** Iniciativa dos inimigos (DND-25): o grupo que rola. */
    groupName?: string | null
}

export interface MaddoxCombatReactionDto {
    status: IMaddoxCombatReaction["status"]
    trigger: MaddoxReactionTrigger
    description: string
    /** Só chegam ao jogador indicado (pendente). */
    options: Pick<CombatOption, "id" | "label" | "detail">[]
    choice: string | null
    deadline: string
    outcome: string | null
}

/** A minha vez no combate tático: economia e o que posso usar (recalculado da ficha a cada leitura). */
export interface MaddoxMyCombatDto {
    myTurn: boolean
    actorKey: string | null
    economy: CombatEconomy | null
    attacksPerAction: number
    options: { action: CombatOption[]; bonus: CombatOption[] } | null
    dying: boolean
    /** DND-41: pedidos de ajuste feitos nesta preparação (o mais recente por último). */
    adjustments?: MaddoxCombatAdjustmentDto[]
}

/** Pedido de ajuste de uma opção (DND-41). `reason` = motivo do Maddox (ou a mensagem genérica de falha). */
export interface MaddoxCombatAdjustmentDto {
    id: string
    economy: "action" | "bonus"
    optionId: string
    optionLabel: string
    text: string
    status: "pending" | "accepted" | "refused" | "error"
    reason: string | null
}

/** Card privado "Sua mesa está pronta" (DND-41). */
export interface MaddoxCombatPrepCardDto {
    characterName: string
    changes: CombatPrepChange[]
    /** DND-78: de onde veio a mesa pronta (cache, só o que mudou, ou a ficha inteira). */
    source?: CombatPrepSource | null
    /** DND-51: pergunta da preparação ao jogador (`awaiting` = esperando a resposta, com o campo no card). */
    question?: MaddoxCombatPrepQuestionDto | null
}

export interface MaddoxCombatPrepQuestionDto {
    prepId: string
    text: string
    status: "awaiting" | "answered" | "expired"
    answer: string | null
    /** ISO: depois disso a preparação segue sem a escolha. */
    deadline: string
    /** A preparação terminou (só então o card diz "Sua mesa está pronta"). */
    settled: boolean
    /** Revisão DND-51 (F10): a preparação parou sem concluir — descartada (combate encerrado ou saída) ou com falha. */
    halted?: "discarded" | "failed" | null
}

export interface MaddoxCombatRewardDto {
    kind: "moedas" | "item" | "outro"
    description: string
    characterName: string | null
    /** Entrou na ficha do personagem (Equilibrado). */
    applied: boolean
    warning: string | null
}

/** Card de início ou fim de combate. No fim, traz o desfecho, os NPCs e as recompensas. */
export interface MaddoxGameCombatEventDto extends MaddoxGameCombatDto {
    event: "start" | "end" | "order"
    outcome: MaddoxCombatOutcome | null
    summary: string
    rewards: MaddoxCombatRewardDto[]
    endedTurn: number | null
}

/** Teste pedido pelo Maddox (Maddox 5). A CD só vem quando a campanha a deixa visível. */
export interface MaddoxGameCheckDto {
    status: MaddoxCheckStatus
    round: number
    kind: MaddoxCheckKind
    ability: AttributeType
    skill: SkillName | null
    mode: MaddoxCheckMode
    reason: string
    /** `null` = CD secreta. */
    dc: number | null
    /** Ficha do personagem (prévia do modificador na tela do jogador indicado). */
    sheetId: string | null
    /** Rolado: resultado oficial do motor de dados, com as partes do modificador usado. */
    roll: DiceRollResponse | null
    modifierParts: CalcPart[]
    /** Nome de quem rolou no lugar do jogador (o dono); `null` = o próprio jogador. */
    rolledByName: string | null
    /** Sucesso ou falha (só com a CD visível). */
    success: boolean | null
    cancelReason: string | null
    /** DND-69: efeitos de teste (prévia no pendente; entrou com os dados ou não entrou com o motivo, no rolado). */
    effects?: MaddoxCheckEffectEntry[]
}

/** Teste pendente do turno do mestre, sem detalhes (para a faixa, o painel e o "Rolar no lugar"). */
export interface MaddoxPendingCheckDto {
    checkId: string
    memberId: string
    characterName: string
}

/** NPC que os jogadores conhecem (nome e foto). */
export interface MaddoxGameNpcDto {
    id: string
    name: string
    portraitUrl: string | null
    /** Situação do NPC (morto aparece esmaecido; Maddox 6). */
    status: "active" | "inactive" | "dead" | "unknown"
    /** Retrato sendo gerado (Maddox 10). */
    portraitGenerating?: boolean
    /** NPC Opex (DND-27): chip "Opex" para todos. */
    opex?: boolean
}

export interface MaddoxGameParticipantDto {
    memberId: string
    userId: string
    name: string
    characterName: string | null
    portraitUrl: string | null
    role: "owner" | "player"
    /** Personagem Opex (DND-26): sem presença (sempre conta como presente) e com o chip "Opex". */
    opex?: boolean
    /** Concluiu a entrevista de personagem. */
    ready: boolean
    /** Faz parte do turno dos jogadores atual (fixado ao abrir o turno). */
    eligible: boolean
    /** Já declarou ou passou neste turno. */
    declared: boolean
    /** Barra de XP (DND-63): só no modo Experiência, com ficha e entrevista concluída. */
    xp?: MaddoxXpProgressDto | null
    /**
     * DND-66: CA do personagem (informação da mesa: todos veem), com a conta por parcela — armadura, DES, itens e cada
     * bônus nomeado. Só nos graus com ficha; no combate tático soma o Escudo (reação) ativo. Ausente sem ficha.
     */
    armorClass?: { value: number; formula: string; parts: CalcPart[] } | null
    /**
     * DND-63: PV da ficha (o grupo vê o PV dos personagens), dentro e fora do combate. Só nos graus com ficha e com PV
     * máximo; ausente sem ficha.
     */
    hp?: { current: number; max: number; temp: number } | null
    /**
     * DND-78: só para o dono da campanha — a preparação de combate guardada deste personagem (`invalidated` = o dono já
     * pediu "Repreparar ficha": o próximo combate prepara a ficha inteira). Ausente sem cache.
     */
    prepCache?: { characterId: string; preparedAt: string; invalidated: boolean } | null
    /** DND-28: com a mesa aberta pelo terminal (MCP das campanhas); a presença da web vem do canal do Pusher. */
    presence?: "terminal" | null
}

/** DND-28: quem narra a mesa — o Maddox do servidor ou a IA do terminal do dono. */
export interface MaddoxGameMasterDto {
    engine: "server" | "harness"
    ownerName: string
    /** Desde quando a mesa espera o mestre do terminal (tarefa aberta); `null` = nada aberto. */
    awaitingSince: string | null
    /** Tipo da tarefa aberta (`narration`, `answer`…). */
    task: string | null
    /** Última volta ao Maddox do servidor por ausência do terminal (ISO). */
    revertedAt: string | null
}

export interface MaddoxGameStateDto {
    campaignId: string
    name: string
    rigor: MaddoxRigorLevel
    status: MaddoxCampaignStatus
    /** Reinício da campanha (DND-50): quando o dono reiniciou; a mesa aberta volta à tela da campanha com o aviso. */
    resetAt?: string | null
    ownerId: string
    maddoxAvatarUrl: string | null
    /** `failed`: a última geração do mestre falhou e a nova tentativa acontece em instantes (Maddox 4). */
    turn: {
        number: number
        phase: MaddoxTurnPhase
        startedAt: string | null
        generating: boolean
        failed: boolean
        /** O turno do mestre espera as rolagens dos testes pedidos (Maddox 5). */
        awaitingChecks: boolean
        pendingChecks: MaddoxPendingCheckDto[]
        /** Combate tático: de quem é a vez neste turno dos jogadores. */
        combatActor?: { actorKey: string; memberId: string; characterName: string } | null
        /** Combate tático: rolagens e reações que o turno do mestre espera (para a faixa e o "no lugar" do dono). */
        pendingCombat?: { id: string; kind: "roll" | "reaction"; memberId: string; characterName: string; label: string }[]
        /**
         * Personagens Opex (DND-26): quem está agindo agora (fora do combate tático, depois dos humanos) ou parou com falha.
         * Com `failed`, a mesa espera o dono ("Tentar de novo" ou "Pular"). No combate, `combat: true`.
         */
        opexActor?: { memberId: string; characterName: string; failed: boolean; error: string | null; combat: boolean } | null
        /** DND-58: personagens que o descanso aberto ainda espera (a mesa só avança quando todos concluírem). */
        restWaiting?: MaddoxRestWaitDto[]
        /** Volta pendente (DND-44), para toda a mesa: a faixa e o aviso das declarações novas nos modais. */
        rewind?: { atTurn: number; originTurn: number; hasNewActions: boolean } | null
        /** O dono está levando a mesa a outro turno agora (trava da volta). */
        rewinding?: boolean
        /** DND-59: o mestre está respondendo uma pergunta ou corrigindo um lembrete; o Rolar dos cards de ação espera. */
        masterReviewing?: boolean
        reviewRetry?: string
    }
    /** DND-28: o mestre da mesa (ausente em respostas antigas = o Maddox do servidor). */
    master?: MaddoxGameMasterDto
    /** Mostra a CD dos testes aos jogadores. */
    showCheckDc: boolean
    /** NPCs que os jogadores conhecem. */
    npcs: MaddoxGameNpcDto[]
    /** Dono com a permissão "Adicionar Personagens Opex": vê "Promover a NPC Opex" e "Remover Opex" (DND-27). */
    canManageOpexNpcs?: boolean
    /** Imagens nas cenas (Maddox 10): situação do pedido manual e do retrato para o dono. */
    sceneImages?: MaddoxSceneImageControlDto
    /** Combate narrativo em andamento (Maddox 6). */
    combat: MaddoxGameCombatDto | null
    participants: MaddoxGameParticipantDto[]
    me: {
        memberId: string | null
        isOwner: boolean
        ready: boolean
        eligible: boolean
        declared: boolean
        /** Minha ficha D&D (só a minha; graus com ficha). */
        sheet: { id: string; slug: string } | null
        /** Subidas de nível que quem vê pode concluir agora (DND-56): o wizard abre sozinho e o aviso fica até concluir. */
        levelUps?: MaddoxLevelUpStepDto[]
        /** Combate tático (Maddox 7). */
        combat?: MaddoxMyCombatDto | null
        /**
         * Botão "Turnos" (DND-44): só o dono recebe. `blockReason` desabilita todas as ações (entrevista, campanha parada,
         * Maddox narrando); `emptyReason` explica a lista vazia; `undoTarget` é o turno de "Desfazer turno".
         */
        rewind?: { blockReason: string | null; emptyReason: string | null; undoTarget: number | null; hasTurns: boolean } | null
    }
    /** Mensagens mais recentes, em ordem cronológica. */
    messages: MaddoxGameMessageDto[]
    /** Há mensagens anteriores (cursor = id da primeira). */
    hasMore: boolean
}

export interface MaddoxGameMessagesPageDto {
    messages: MaddoxGameMessageDto[]
    hasMore: boolean
}

// ── Streaming da mesa (Maddox 4) ──────────────────────────────────────────────

/** Geração do Maddox em andamento (narração do turno ou resposta a uma pergunta), igual para todos. */
export interface MaddoxLiveGenerationDto {
    liveId: string
    kind: "narration" | "answer"
    turnNumber: number
    /** Resposta: a pergunta respondida. */
    replyToId: string | null
    /** Texto já transmitido (citações do catálogo em negrito até a gravação). */
    text: string
    /** O Maddox está usando uma ferramenta (consultando ou gravando as anotações da campanha). */
    tool: boolean
    startedAt: string
    /** Bloco de um adversário no combate tático (DND-25): os dados já rolados nesta geração, em ordem. */
    rolls?: MaddoxLiveRollDto[]
}

/** Dado de um adversário rolado durante a geração (ataque, dano, salvaguarda, efeito), repetido na tela de todos. */
export interface MaddoxLiveRollDto {
    id: string
    actorName: string
    label: string
    step: "attack" | "damage" | "save" | "heal"
    targetName: string | null
    /** `fumble` = 1 natural no ataque (DND-53): erra como `miss`, com o tratamento visual da falha crítica. */
    verdict: "hit" | "miss" | "critical" | "fumble" | "success" | "fail" | null
    amount: number | null
    damageType: string | null
    roll: DiceRollResponse
}

/** Linhas do stream NDJSON da mesa (`GET …/game/stream`). Reconectar recomeça pelo `snapshot`. */
export type MaddoxGameStreamLine =
    | { type: "snapshot"; live: MaddoxLiveGenerationDto[] }
    | { type: "live-start"; live: MaddoxLiveGenerationDto }
    | { type: "delta"; liveId: string; text: string }
    /** Texto ao vivo inteiro, substituindo o anterior (DND-52: narração reescrita depois das ferramentas). */
    | { type: "live-text"; liveId: string; text: string }
    | { type: "tool"; liveId: string; running: boolean }
    | { type: "live-end"; liveId: string; messageId: string | null; error: string | null }
    | { type: "check-rolled"; messageId: string; roll: DiceRollResponse }
    | { type: "rest-rolled"; messageId: string; characterId: string; roll: DiceRollResponse }
    | { type: "combat-rolled"; messageId: string; roll: DiceRollResponse }
    | { type: "combat-step-rolled"; messageId: string; stepIndex: number; roll: DiceRollResponse }
    | { type: "live-roll"; liveId: string; roll: MaddoxLiveRollDto }
    | { type: "ping" }
