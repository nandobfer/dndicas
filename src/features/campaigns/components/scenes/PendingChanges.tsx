import { useState } from "react"
import { Copy, Eye, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Command } from "../../hooks/useCampaignScenes"
import { publicationStamp } from "../../scenes/publish"
import type { Scene } from "../../scenes/schema"
import { pendingLines } from "../../scenes/view"
import { MasterOnlyCheck } from "../preparation/scene-prep/MasterOnlyCheck"

type Asked = { action: "apply" | "discard-pending"; scene: Scene; version: number }

/**
 * O que uma cena da mesa ainda guarda sem os jogadores verem (DND-159). Nada aqui acontece sozinho: abrir a tela, reconectar ou editar a
 * cena não aplica, não copia e não descarta.
 */
export function PendingChanges({ scene, version, locked, busy, save, copy }: { scene: Scene; version: number; locked: boolean; busy: boolean; save: (cmd: Command) => Promise<void>; copy: () => void }) {
    const [asked, ask] = useState<Asked>()
    const [allowed, allow] = useState(false)
    const [error, fail] = useState("")
    const { pending } = scene
    if (!pending) return null
    const request = (action: Asked["action"]) => {
        fail("")
        allow(false)
        ask({ action, scene, version })
    }
    const applying = asked?.action === "apply"
    const secret = applying && asked.scene.pending?.map && asked.scene.exposure === "master" ? [asked.scene.mapName] : []
    const run = async () => {
        if (!asked) return
        try {
            await save({
                action: asked.action,
                scene: asked.scene,
                version: asked.version,
                operation: randomId(),
                ...(secret.length ? { confirmed: allowed, publication: publicationStamp([asked.scene]) } : {}),
            })
            ask(undefined)
        } catch (e) {
            fail(apiErrorMessage(e, "Não foi possível concluir. Confira a cena e tente de novo."))
        }
    }
    const lines = pendingLines(pending)
    return (
        <section aria-label={`Alterações fora da mesa de ${scene.name}`} className="space-y-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm">
            <h4 className="font-medium text-amber-100">Alterações fora da mesa</h4>
            <ul className="space-y-0.5 text-xs text-white/75">
                {lines.map((line) => (
                    <li key={line} className="break-words">
                        {line}
                    </li>
                ))}
            </ul>
            {pending.reserved > 0 && (
                <p className="text-xs text-white/60">
                    {pending.reserved === 1 ? "1 token reservado" : `${pending.reserved} tokens reservados`} para encontros. Entram quando você iniciar o encontro ou chamar o reforço.
                </p>
            )}
            {pending.conflict && <p className="text-xs text-amber-100">A mesa mudou no mesmo ponto, então não dá para aplicar. Guarde como nova cena ou descarte.</p>}
            <div className="flex flex-wrap gap-2 pointer-coarse:[&>button]:min-h-11">
                {!pending.conflict && (
                    <Button size="sm" variant="secondary" disabled={locked} onClick={() => request("apply")}>
                        <Eye aria-hidden /> Aplicar na mesa
                    </Button>
                )}
                <Button size="sm" variant="outline" disabled={locked} onClick={copy}>
                    <Copy aria-hidden /> Guardar como nova cena
                </Button>
                <Button size="sm" variant="ghost" disabled={locked} onClick={() => request("discard-pending")}>
                    <Trash2 aria-hidden /> Descartar
                </Button>
            </div>
            <ConfirmDialog
                open={!!asked}
                onOpenChange={(open) => !open && ask(undefined)}
                title={applying ? "Aplicar na mesa?" : "Descartar as alterações guardadas?"}
                description={applying ? "Os jogadores passam a ver o resultado na hora. Tokens ocultos e portas secretas continuam escondidos." : "A cena fica igual ao que está na mesa. Não dá para desfazer."}
                items={asked?.scene.pending ? pendingLines(asked.scene.pending) : undefined}
                confirmLabel={applying ? "Aplicar na mesa" : "Descartar"}
                variant={applying ? "default" : "destructive"}
                pending={busy}
                confirmDisabled={secret.length > 0 && !allowed}
                onConfirm={() => void run()}
            >
                <MasterOnlyCheck names={secret} checked={allowed} onChange={allow} />
                {error && (
                    <p role="alert" className="text-sm text-amber-200">
                        {error}
                    </p>
                )}
            </ConfirmDialog>
        </section>
    )
}
