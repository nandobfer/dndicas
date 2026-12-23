import { useState } from "react"
import { ClipboardList, Plus } from "lucide-react"
import type { CheckView } from "../../checks/schema"
import { playersOf } from "../../dice/destination"
import type { ActorView } from "../../combat/schema"
import type { TableChecks } from "../../hooks/useCampaignChecks"
import type { Campaign } from "../../types"
import { WindowTabs } from "../window"
import { CheckProgress } from "./CheckProgress"
import { CheckRequestForm } from "./CheckRequestForm"

export const pendingTargets = (items: CheckView[]) => items.reduce((n, c) => n + c.targets.filter((t) => t.status === "pending").length, 0)

/** Painel do mestre: novo pedido e o andamento de cada jogador. */
export function CheckPanel({ campaign, checks, actors }: { campaign: Campaign; checks: TableChecks; actors: ActorView[] }) {
    const pending = pendingTargets(checks.items)
    const [tab, select] = useState<"new" | "progress">(pending ? "progress" : "new")
    const players = new Map(playersOf(campaign).map((m) => [m.id, m.name]))
    const candidates = actors.flatMap((a) => {
        const player = a.kind === "character" && a.key ? players.get(a.member ?? "") : undefined
        return player ? [{ id: a.key!.split(":")[1], name: a.name, player }] : []
    })
    async function submit(input: Parameters<TableChecks["open"]>[0]) {
        const accepted = await checks.open(input)
        if (accepted) select("progress")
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
                        content: <CheckRequestForm candidates={candidates} disabled={!checks.live} submit={submit} />,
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
