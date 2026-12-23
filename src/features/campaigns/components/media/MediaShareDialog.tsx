import { useId, useState } from "react"
import { Loader2, Share2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Checkbox } from "@/core/ui/checkbox"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { base, writeMedia } from "../../hooks/useCampaignMedia"
import { presenceLabel, type useCampaignPresence } from "../../hooks/useCampaignRealtime"
import type { Campaign } from "../../types"
import type { Material } from "../../media/schema"
import { MasterOnlyCheck } from "../preparation/scene-prep/MasterOnlyCheck"
import { TextField, WindowError, WindowSection } from "../window"

const audiences = [
    { value: "all", label: "Todos os jogadores" },
    { value: "some", label: "Selecionar jogadores" },
] as const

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
        [busy, wait] = useState(false),
        [revoking, revoke] = useState(false),
        [secret, mark] = useState(item.exposure === "master"),
        [allowed, allow] = useState(false)
    const prefix = useId()
    const players = campaign.members.filter((m) => m.role === "player"),
        url = base(campaign) + (item.shareId ? "/shares/" + item.shareId : "/" + item.id + "/shares")
    async function save(action: "save" | "present" | "delete") {
        wait(true)
        fail("")
        try {
            await writeMedia(
                url + (action === "present" ? "/present" : ""),
                action === "save" ? { title, recipients: all ? "all" : ids } : undefined,
                item.revision,
                action === "delete" ? "DELETE" : action === "save" && item.shareId ? "PATCH" : "POST",
                undefined,
                allowed,
            )
            changed()
            close()
        } catch (e) {
            if ((e as { code?: string }).code === "MASTER_ONLY") mark(true)
            fail(e instanceof Error ? e.message : "Não foi possível apresentar.")
        } finally {
            wait(false)
        }
    }
    return (
        <WindowSection title={item.shareId ? "Gerenciar acesso" : "Apresentar aos jogadores"} Icon={Share2}>
            <fieldset disabled={busy} className="min-w-0 space-y-3">
                <TextField
                    label="Título exibido aos jogadores"
                    value={title}
                    maxLength={120}
                    error={title.trim() ? undefined : "Dê um título ao material."}
                    onChange={(e) => set(e.target.value)}
                />
                <OptionTabs aria-label="Quem recebe" options={audiences} value={all ? "all" : "some"} onChange={(v) => mode(v === "all")} />
                {players.length ? (
                    <ul className="space-y-1">
                        {players.map((m) => (
                            <li key={m.id}>
                                <label
                                    htmlFor={prefix + m.id}
                                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-white/10 bg-white/5 px-2 py-1.5 transition-colors has-[:checked]:border-primary has-[:checked]:bg-primary/15 has-[:disabled]:cursor-default"
                                >
                                    <Checkbox
                                        id={prefix + m.id}
                                        checked={all || ids.includes(m.id)}
                                        disabled={all}
                                        onCheckedChange={(v) => choose(v ? [...ids, m.id] : ids.filter((id) => id !== m.id))}
                                    />
                                    <StaticMemberAvatar name={m.name} color={m.primaryColor} imageUrl={m.avatarUrl} className="size-7" />
                                    <span className="min-w-0 truncate" title={m.name}>
                                        {m.name}
                                    </span>
                                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">{presenceLabel(presence ?? null, m.userId)}</span>
                                </label>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-xs text-muted-foreground">Nenhum jogador entrou na campanha ainda.</p>
                )}
                <MasterOnlyCheck names={secret ? [item.name] : []} checked={allowed} onChange={allow} />
                <WindowError>{!revoking && error}</WindowError>
                <div className="flex flex-wrap justify-end gap-2">
                    {item.shareId && (
                        <Button
                            type="button"
                            size="sm"
                            variant="destructive"
                            className="mr-auto"
                            onClick={() => {
                                fail("")
                                revoke(true)
                            }}
                        >
                            Revogar de todos
                        </Button>
                    )}
                    <Button type="button" size="sm" variant="ghost" onClick={close}>
                        Cancelar
                    </Button>
                    {item.shareId && (
                        <Button type="button" size="sm" variant="outline" disabled={secret && !allowed} onClick={() => save("present")}>
                            Apresentar novamente
                        </Button>
                    )}
                    <Button type="button" size="sm" disabled={(secret && !allowed) || !title.trim() || !(all ? players : ids).length} onClick={() => save("save")}>
                        {busy && !revoking && <Loader2 className="animate-spin" aria-hidden />}
                        {item.shareId ? "Salvar acesso" : "Confirmar e apresentar"}
                    </Button>
                </div>
            </fieldset>
            <ConfirmDialog
                open={revoking}
                variant="destructive"
                pending={busy}
                title="Revogar o acesso de todos?"
                description="O material some da tela dos jogadores e da lista de compartilhados deles."
                items={[item.name]}
                confirmLabel="Revogar"
                onOpenChange={(open) => {
                    revoke(open)
                    fail("")
                }}
                onConfirm={() => void save("delete")}
            >
                <WindowError>{error}</WindowError>
            </ConfirmDialog>
        </WindowSection>
    )
}
