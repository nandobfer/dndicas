import type { Campaign } from "../types"
import type { Destination, Entry, Visibility } from "./schema"

/** Escolha feita na tela. `member` só vale na privada do mestre e pode faltar enquanto ele não escolhe. */
export type RollChoice = { visibility: Visibility; member?: string }
type Table = Pick<Campaign, "me"> & { members?: Campaign["members"] }
export const publicChoice: RollChoice = { visibility: "public" }

export const isMaster = ({ me }: Table) => me.role === "owner"
export const playersOf = ({ members }: Table) => (members ?? []).filter((m) => m.role === "player")
const nameOf = ({ members }: Table, id?: string) => members?.find((m) => m.id === id)?.name

/** Texto do destino e o que vai no pedido. Com `blocked`, a rolagem não sai: ela nunca cai em Pública por falta de dado. */
export function describeChoice(choice: RollChoice, table: Table): { value?: Destination; suffix: string; blocked?: string } {
    if (choice.visibility === "public") return { suffix: "" }
    if (choice.visibility === "secret") return { value: { visibility: "secret" }, suffix: " em segredo" }
    if (!isMaster(table)) return { value: { visibility: "private" }, suffix: " só para o mestre" }
    const target = playersOf(table).find((m) => m.id === choice.member)
    if (!target) return { suffix: " em privado", blocked: "Escolha o jogador que vai receber a rolagem privada." }
    return { value: { visibility: "private", member: target.id }, suffix: ` só para ${target.name}` }
}
/** Selo do resultado restrito. As públicas não têm selo. */
export function secrecyLabel({ visibility, with: other, author }: Entry, table: Table) {
    if (visibility === "secret") return "Secreta"
    if (visibility !== "private") return
    if (!isMaster(table)) return "Privada com o mestre"
    return `Privada com ${nameOf(table, other ?? author.memberId) ?? "um jogador"}`
}
export const destinationColors: Record<Visibility, { panel: string; button: string; badge: string }> = {
    public: { panel: "border-white/20", button: "", badge: "" },
    private: {
        panel: "border-sky-400/70",
        button: "bg-sky-600 text-white hover:bg-sky-500",
        badge: "border-sky-400/50 bg-sky-500/20 text-sky-100",
    },
    secret: {
        panel: "border-violet-400/70",
        button: "bg-violet-600 text-white hover:bg-violet-500",
        badge: "border-violet-400/50 bg-violet-500/20 text-violet-100",
    },
}
