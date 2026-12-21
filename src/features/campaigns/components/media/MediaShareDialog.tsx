import { useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Checkbox } from "@/core/ui/checkbox"
import { GlassSelector } from "@/components/ui/glass-selector"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { base, writeMedia } from "../../hooks/useCampaignMedia"
import { presenceLabel, type useCampaignPresence } from "../../hooks/useCampaignRealtime"
import type { Campaign } from "../../types"
import type { Material } from "../../media/schema"
export function MediaShareDialog({
    campaign,
    item,
    close,
    changed,
    presence,
}: {
    campaign: Campaign
    item: Material
    close: () => void
    changed: () => void
    presence?: ReturnType<typeof useCampaignPresence>
}) {
    const [title, set] = useState(item.name),
        [ids, choose] = useState(item.recipients ?? []),
        [all, mode] = useState(!item.shareId),
        [error, fail] = useState(""),
        [busy, wait] = useState(false)
    const prefix = useId()
    const players = campaign.members.filter((m) => m.role === "player"),
        url = base(campaign) + (item.shareId ? "/shares/" + item.shareId : "/" + item.id + "/shares")
    async function save(action: "save" | "present" | "delete") {
        if (action === "delete" && !window.confirm("Revogar o acesso de todos?")) return
        wait(true)
        try {
            await writeMedia(
                url + (action === "present" ? "/present" : ""),
                action === "save" ? { title, recipients: all ? "all" : ids } : undefined,
                item.revision,
                action === "delete" ? "DELETE" : action === "save" && item.shareId ? "PATCH" : "POST",
            )
            changed()
            close()
        } catch (e) {
            fail(e instanceof Error ? e.message : "Não foi possível apresentar.")
        } finally {
            wait(false)
        }
    }
    return (
        <fieldset disabled={busy} className="space-y-3 rounded-xl border p-4">
            <label>
                Título exibido aos jogadores
                <Input value={title} maxLength={120} onChange={(e) => set(e.target.value)} />
            </label>
            <GlassSelector
                className="max-w-full flex-wrap"
                value={all ? "all" : "some"}
                allowDeselect={false}
                options={[
                    { value: "all", label: "Todos os jogadores", activeColor: "bg-primary" },
                    { value: "some", label: "Selecionar jogadores", activeColor: "bg-primary" },
                ]}
                onChange={(v) => mode(v === "all")}
            />
            {players.map((m) => (
                <div key={m.id} className="flex items-center gap-2">
                    <Checkbox
                        id={prefix + m.id}
                        checked={all || ids.includes(m.id)}
                        disabled={all}
                        onCheckedChange={(v) => choose(v ? [...ids, m.id] : ids.filter((id) => id !== m.id))}
                    />
                    <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} />
                    <label htmlFor={prefix + m.id}>{m.name} · {presenceLabel(presence ?? null, m.userId)}</label>
                </div>
            ))}
            <div className="flex flex-wrap gap-2">
                <Button disabled={!title.trim() || !(all ? players : ids).length} onClick={() => save("save")}>
                    {item.shareId ? "Salvar acesso" : "Confirmar e apresentar"}
                </Button>
                {item.shareId && (
                    <>
                        <Button onClick={() => save("present")}>Apresentar novamente</Button>
                        <Button variant="destructive" onClick={() => save("delete")}>
                            Revogar de todos
                        </Button>
                    </>
                )}
                <Button variant="ghost" onClick={close}>
                    Cancelar
                </Button>
            </div>
            {error && <p role="alert">{error}</p>}
        </fieldset>
    )
}
