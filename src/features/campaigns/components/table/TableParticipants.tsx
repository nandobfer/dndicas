import { Button } from "@/components/ui/opex/button"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { presenceLabel, type useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { toggleDock, useDock } from "../../table/dock"
import type { TableSession } from "../../table/realtime/session"
import type { Campaign } from "../../types"

/**
 * Nome, cor e presença de cada pessoa. Em tela pequena vira um botão com os avatares, que abre a mesma lista.
 * A sala só conhece quem está no andar: com vários, quem falta nela pode estar na mesa em outro.
 */
export function TableParticipants({
    campaign,
    room,
    presence,
    compact,
    floors = false,
}: {
    campaign: Campaign
    room?: TableSession | null
    presence: ReturnType<typeof useCampaignPresence>
    compact: boolean
    floors?: boolean
}) {
    const open = useDock().panel === "people",
        { members } = campaign
    return (
        <>
            {compact && (
                <Button
                    size="sm"
                    variant="ghost"
                    className="shrink-0 gap-0 px-1"
                    aria-label={`Participantes · ${members.length}`}
                    aria-expanded={open}
                    onClick={() => toggleDock("people")}
                >
                    {members.slice(0, 3).map((m) => (
                        <span key={m.id} className="-ml-2 rounded-full ring-2 ring-slate-950 first:ml-0">
                            <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} className="size-6" />
                        </span>
                    ))}
                    {members.length > 3 && <span className="ml-1 text-xs">+{members.length - 3}</span>}
                </Button>
            )}
            <div aria-label="Participantes" data-table-panel-of="people" className="flex min-w-0 gap-3 overflow-x-auto overscroll-contain [scrollbar-width:none]">
                {members.map((m) => (
                    <div key={m.id} className="flex shrink-0 items-center gap-1 text-xs">
                        <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} className="size-8" />
                        <div>
                            <p style={{ color: m.primaryColor }}>{m.name}</p>
                            {room?.ready && Array.from(room.members.values()).includes(m.id)
                                ? "Na mesa"
                                : presenceLabel(room?.ready && presence && !floors ? { ...presence, table: [] } : presence, m.userId)}
                        </div>
                    </div>
                ))}
            </div>
        </>
    )
}
