import { useEffect, useRef, useState } from "react"
import { ClipboardList, Plus } from "lucide-react"
import type { CheckView } from "../../checks/schema"
import { playersOf } from "../../dice/destination"
import type { ActorView } from "../../combat/schema"
import type { TableChecks } from "../../hooks/useCampaignChecks"
import type { Campaign } from "../../types"
import { WindowTabs } from "../window"
import { CheckProgress } from "./CheckProgress"
import { CheckRequestForm, type CheckCandidate } from "./CheckRequestForm"

export const pendingTargets = (items: CheckView[]) => items.reduce((n, c) => n + c.targets.filter((t) => t.status === "pending").length, 0)

/** Personagens de jogador que podem receber um pedido. */
export function checkCandidates(campaign: Campaign, actors: ActorView[]): CheckCandidate[] {
    const players = playersOf(campaign)
    return actors.flatMap((a) => {
        const player = a.kind === "character" && a.key ? players.find((m) => m.id === a.member) : undefined
        return player ? [{ id: a.key!.split(":")[1], name: a.name, player: player.name }] : []
    })
}
/** Personagem escolhido no menu do token. `turn` muda a cada pedido, inclusive para o mesmo personagem. */
export type CheckPreset = { id: string; turn: number }

/** Painel do mestre: novo pedido e o andamento de cada jogador. */
export function CheckPanel({ campaign, checks, actors, preset }: { campaign: Campaign; checks: TableChecks; actors: ActorView[]; preset?: CheckPreset }) {
    const pending = pendingTargets(checks.items)
    const [tab, select] = useState<"new" | "progress">(pending && !preset ? "progress" : "new")
    const [shown, remember] = useState(preset?.turn)
    if (preset && shown !== preset.turn) {
        remember(preset.turn)
        select("new")
    }
    const turn = useRef(preset?.turn)
    useEffect(() => {
        turn.current = preset?.turn ?? turn.current
    })
    const players = new Map(playersOf(campaign).map((m) => [m.id, m.name]))
    const candidates = checkCandidates(campaign, actors)
    async function submit(input: Parameters<TableChecks["open"]>[0]) {
        const sent = turn.current
        const accepted = await checks.open(input)
        // Um personagem escolhido no mapa durante o envio já está no formulário: a confirmação não o tira da frente.
        if (accepted && sent === turn.current) select("progress")
        return accepted
    }
    return (
        <div className="flex min-h-full flex-col">
            <WindowTabs
                keep
                label="Testes"
                active={tab}
                onSelect={select}
                tabs={[
                    {
                        id: "new",
                        label: "Novo teste",
                        Icon: Plus,
                        content: <CheckRequestForm candidates={candidates} disabled={!checks.live} submit={submit} preset={preset} />,
                    },
                    {
                        id: "progress",
                        label: "Em andamento",
                        Icon: ClipboardList,
                        badge: pending,
                        content: <CheckProgress checks={checks} players={players} />,
                    },
                ]}
            />
        </div>
    )
}
