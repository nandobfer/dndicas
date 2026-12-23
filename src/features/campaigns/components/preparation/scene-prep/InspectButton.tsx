"use client"

import { useId, useState } from "react"
import { ScanSearch } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { usePlaceEstimate } from "../../../hooks/useCampaignScenePrep"
import { PLACE_LIMITS } from "../../../scene-prep/constants"
import { costText } from "../materials/materials-ui"

/** Folga sobre a estimativa: a cobrança do provedor pode passar um pouco dela. */
export const ceilingOf = (usd: number | null) => (usd === null ? 1 : Math.min(PLACE_LIMITS.maxUsd, Math.max(0.01, Math.ceil(usd * 150) / 100)))
/** Teto digitado, com vírgula ou ponto. Nulo: não é um valor aceito. */
export function parseCeiling(text: string): number | null {
    const usd = Number(text.trim().replace(",", "."))
    return text.trim() && Number.isFinite(usd) && usd > 0 && usd <= PLACE_LIMITS.maxUsd ? usd : null
}

export function CeilingField({ value, suggested, onChange }: { value: string | null; suggested: number; onChange: (value: string) => void }) {
    const id = useId()
    const shown = value ?? String(suggested).replace(".", ",")
    const wrong = parseCeiling(shown) === null
    return (
        <div className="space-y-1.5">
            <Label htmlFor={id}>Teto de custo (US$)</Label>
            <Input id={id} inputMode="decimal" className="w-32" value={shown} aria-invalid={wrong || undefined} aria-describedby={`${id}-hint`} onChange={(event) => onChange(event.target.value)} />
            <p id={`${id}-hint`} className={wrong ? "text-xs text-amber-200" : "text-xs text-white/60"}>
                {wrong ? `Informe um valor entre 0,01 e ${PLACE_LIMITS.maxUsd}.` : "A IA para antes de passar deste valor."}
            </p>
        </div>
    )
}

/** Pede a conferência de uma imagem, com o preço e o teto antes de qualquer cobrança. */
export function InspectButton({ campaignId, sceneId, again, disabled, busy, onInspect }: { campaignId: string; sceneId: string; again: boolean; disabled: boolean; busy: boolean; onInspect: (limitUsd: number) => Promise<unknown> }) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button size="sm" variant="outline" disabled={disabled || busy} onClick={() => setOpen(true)}>
                <ScanSearch aria-hidden /> {again ? "Conferir de novo com IA" : "Conferir com IA"}
            </Button>
            {open && <InspectDialog campaignId={campaignId} sceneId={sceneId} busy={busy} onClose={() => setOpen(false)} onInspect={onInspect} />}
        </>
    )
}

function InspectDialog({ campaignId, sceneId, busy, onClose, onInspect }: { campaignId: string; sceneId: string; busy: boolean; onClose: () => void; onInspect: (limitUsd: number) => Promise<unknown> }) {
    const { data, isError } = usePlaceEstimate(campaignId, [sceneId])
    const [typed, setTyped] = useState<string | null>(null)
    const suggested = ceilingOf(data?.totalUsd ?? null)
    const limit = typed === null ? suggested : parseCeiling(typed)
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Conferir esta imagem com IA?"
            description="Uma chamada paga procura a área do mapa, a grade e os segredos impressos. Ela só sugere: nada muda sem você."
            confirmLabel="Autorizar e conferir"
            pending={busy}
            confirmDisabled={limit === null || (!data && !isError)}
            onConfirm={() => void (limit !== null && onInspect(limit).then(onClose))}
        >
            <div className="space-y-3 text-sm text-white/80">
                <p role="status">{!data ? (isError ? "Não foi possível estimar o custo agora." : "Calculando o custo…") : data.totalUsd === null ? "O provedor não informa o preço deste modelo: o teto não consegue limitar esta chamada." : `Custo estimado: ${costText(data.totalUsd)}.`}</p>
                <CeilingField value={typed} suggested={suggested} onChange={setTyped} />
            </div>
        </ConfirmDialog>
    )
}
