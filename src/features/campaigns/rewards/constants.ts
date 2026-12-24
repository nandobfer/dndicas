/** Recompensas da sessão (DND-138): o prêmio planejado fica no roteiro; a entrega é um lançamento permanente. */

/** `treasure` e `special` entram na ficha; `document` é revelado, não entregue; `narrative` só registra quem recebeu. */
export const REWARD_TYPES = ["treasure", "special", "document", "narrative"] as const
export type RewardType = (typeof REWARD_TYPES)[number]
export const REWARD_TYPE_LABELS: Record<RewardType, string> = { treasure: "Tesouro", special: "Item especial", document: "Documento", narrative: "Narrativa" }

/** As moedas da ficha, da mais valiosa para a menos. */
export const COINS = ["pp", "gp", "ep", "sp", "cp"] as const
export type Coin = (typeof COINS)[number]
export type Coins = Record<Coin, number>
export const COIN_LABELS: Record<Coin, string> = { pp: "PL", gp: "PO", ep: "PE", sp: "PP", cp: "PC" }
export const COIN_NAMES: Record<Coin, string> = { pp: "Platina", gp: "Ouro", ep: "Electro", sp: "Prata", cp: "Cobre" }

export const REWARD_MOVES = ["deliver", "transfer", "undo"] as const
export type RewardMove = (typeof REWARD_MOVES)[number]
export const REWARD_MOVE_LABELS: Record<RewardMove, string> = { deliver: "Entrega", transfer: "Transferência", undo: "Desfeito" }

/** A linha das moedas do bloco: não tem id próprio no roteiro. */
export const COINS_LINE = "coins"
export const REWARD_LIMITS = { coins: 1_000_000, note: 300, history: 100, shares: 50 } as const
