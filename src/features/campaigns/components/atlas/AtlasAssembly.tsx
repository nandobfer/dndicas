"use client"

import { AnimatePresence, motion } from "framer-motion"
import { Loader2, RefreshCw, Sparkles, Square, TriangleAlert } from "lucide-react"
import { fadeUp } from "@/components/motion/presets"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Skeleton } from "@/core/ui/skeleton"
import { ASSEMBLY_STAGE_LABELS } from "../../atlas/assembly-schema"
import { useAssemblyEstimate, type AtlasAssembly } from "../../hooks/useAtlasAssembly"
import { costText, plural } from "../preparation/materials/materials-ui"

/** Andamento, falha e o que ficou para depois. Nada aqui bloqueia o atlas. */
export function AssemblyStatus({ assembly, onStart }: { assembly: AtlasAssembly; onStart: () => void }) {
    const { data, busy } = assembly
    if (!data) return null
    const { state, progress, left, failure, canEdit } = data
    const running = state === "running"
    const rest = [left.texts && `${plural(left.texts, ["texto novo ou alterado espera", "textos novos ou alterados esperam"])} sua confirmação do custo`, left.maps && `${plural(left.maps, ["mapa espera", "mapas esperam"])} a leitura`, left.places && `${plural(left.places, ["lugar não coube", "lugares não couberam"])} no limite do atlas`].filter(Boolean).join("; ")
    const text = running ? `${ASSEMBLY_STAGE_LABELS[progress.stage]}${progress.total > 1 ? ` (${Math.min(progress.done + 1, progress.total)} de ${progress.total})` : ""}…` : state === "failed" ? failure : state === "canceled" ? "A montagem foi parada. O que já entrou no atlas continua aqui." : rest && `${rest[0]!.toUpperCase()}${rest.slice(1)}.`
    return (
        <AnimatePresence initial={false}>
            {text && (
                <motion.div key={state} variants={fadeUp} initial="hidden" animate="visible" exit="exit" className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-sm ${running ? "border-primary/40 bg-primary/10 text-white/90" : "border-amber-400/25 bg-amber-500/10 text-amber-100"}`}>
                    {running ? <Loader2 className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden /> : <TriangleAlert className="size-4 shrink-0" aria-hidden />}
                    <p role="status" className="min-w-0 flex-1 basis-48">
                        {text}
                        {running && <span className="block text-xs text-white/60">Os lugares aparecem conforme ficam prontos, só para você. Pode sair desta tela.</span>}
                    </p>
                    {canEdit && running && (
                        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" disabled={busy} onClick={() => void assembly.cancel()}>
                            <Square aria-hidden /> Parar
                        </Button>
                    )}
                    {canEdit && !running && data.ai.text && (state !== "ready" || left.texts > 0 || (left.maps > 0 && data.ai.vision)) && (
                        <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" disabled={busy} onClick={onStart}>
                            <RefreshCw aria-hidden /> {state === "failed" ? "Tentar de novo" : "Continuar"}
                        </Button>
                    )}
                </motion.div>
            )}
        </AnimatePresence>
    )
}

export function AssemblyDialog({ campaignId, assembly, onClose }: { campaignId: string; assembly: AtlasAssembly; onClose: () => void }) {
    const { data, isError, isFetching } = useAssemblyEstimate(campaignId)
    const items = data ? [...(data.places ? [plural(data.places, ["local do diário para situar", "locais do diário para situar"])] : []), ...(data.scenes ? [plural(data.scenes, ["cena do roteiro sem lugar", "cenas do roteiro sem lugar"])] : []), ...(data.pages ? [`${plural(data.pages, ["página com mapa", "páginas com mapa"])} nos materiais${data.maps < data.pages ? `; ${data.maps ? `esta montagem lê até ${data.maps}` : "a leitura de mapas está desligada"}` : ""}`] : [])] : []
    return (
        <ConfirmDialog
            open
            onOpenChange={(open) => !open && onClose()}
            title="Montar o atlas com IA?"
            description="A IA organiza os lugares que você já aprovou, liga os mapas dos materiais e propõe o itinerário. Tudo nasce “Só mestre”, e o que você já mudou ou tirou não é desfeito."
            items={items}
            confirmLabel="Montar atlas"
            pending={assembly.busy}
            confirmDisabled={!data && !isError}
            onConfirm={() => void assembly.start(data?.reference ?? null).then((ok) => ok && onClose())}
        >
            {data ? (
                <p className="text-sm text-muted-foreground">{data.calls ? `Custo estimado: ${costText(data.usd)}, em ${plural(data.calls, ["chamada", "chamadas"])} de IA. Mapas novos nunca são gerados sozinhos.` : "Não há nada novo para a IA ler: a organização só é conferida, sem custo."}</p>
            ) : isFetching ? (
                <div role="status" className="space-y-2 motion-reduce:[&_*]:animate-none">
                    <span className="sr-only">Calculando o custo…</span>
                    <Skeleton className="h-4 w-3/4 bg-white/[0.07]" />
                    <Skeleton className="h-4 w-1/2 bg-white/[0.07]" />
                </div>
            ) : (
                <p role="alert" className="text-sm text-amber-200">Não foi possível calcular o custo agora. A montagem pode gerar cobrança no provedor de IA.</p>
            )}
        </ConfirmDialog>
    )
}

export const AssembleButton = ({ assembly, onStart }: { assembly: AtlasAssembly; onStart: () => void }) =>
    assembly.data?.canEdit && assembly.data.ai.text && assembly.data.state !== "running" ? (
        <Button size="sm" variant="outline" className="h-9" disabled={assembly.busy} onClick={onStart}>
            <Sparkles aria-hidden /> {assembly.data.state ? "Atualizar com IA" : "Montar atlas com IA"}
        </Button>
    ) : null
