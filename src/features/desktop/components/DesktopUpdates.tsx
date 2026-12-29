"use client"

import { useEffect, useRef, useState } from "react"
import { useIsMutating } from "@tanstack/react-query"
import { CheckCircle2, Clock, Download, Loader2, RefreshCw, ShieldAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/core/ui/button"
import { Progress } from "@/core/ui/progress"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalHeader, GlassModalTitle } from "@/components/ui/glass-modal"
import { acknowledgeUpdate, cancelUpdateExit, cancelUpdateSchedule, checkUpdate, connectDesktop, hasCapability, isDesktop, requestUpdate, useDesktop } from "../runtime"
import { currentHolds, useUpdateHold } from "../update-activity"
import { CHANNEL_LABELS, failureLabel, holdLabel, type UpdatePhase, type UpdateStatus } from "../update-contract"
import { refreshUpdates, showUpdates, startUpdates, useDesktopUpdates } from "../updates"
import { ReleaseNotes } from "./ReleaseNotes"

type Outcome = NonNullable<UpdateStatus["outcome"]>

const TITLES: Record<UpdatePhase, string> = {
    unavailable: "Esta instalação não recebe atualizações",
    idle: "Ainda não verificado",
    checking: "Verificando atualizações...",
    current: "Você está na versão mais recente",
    available: "Nova versão encontrada",
    "download-held": "O download vai começar depois",
    downloading: "Baixando a atualização",
    verifying: "Conferindo a atualização...",
    ready: "Atualização pronta",
    "install-held": "Atualização pronta, esperando você terminar",
    scheduled: "A atualização será instalada ao sair",
    installing: "Abrindo o instalador...",
    failed: "Não foi possível atualizar",
}
const BUSY: UpdatePhase[] = ["checking", "verifying", "installing"]
/** Fases com uma operação em curso, em que o pedido não teria efeito. */
const UNCHECKABLE: UpdatePhase[] = [...BUSY, "downloading"]
const megabytes = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`

function PhaseIcon({ phase }: { phase: UpdatePhase }) {
    if (BUSY.includes(phase)) return <Loader2 className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
    if (phase === "failed" || phase === "unavailable") return <ShieldAlert className="size-5 shrink-0 text-amber-300" aria-hidden />
    if (phase === "current") return <CheckCircle2 className="size-5 shrink-0 text-emerald-400" aria-hidden />
    if (phase === "download-held" || phase === "install-held" || phase === "scheduled") return <Clock className="size-5 shrink-0 text-primary" aria-hidden />
    return <Download className="size-5 shrink-0 text-primary" aria-hidden />
}

/** Situação da atualização e as escolhas possíveis agora. O aplicativo confere tudo de novo antes de encerrar. */
export function UpdatePanel({ status, outcome }: { status: UpdateStatus; outcome: Outcome | null }) {
    const [busy, setBusy] = useState(false)
    const { phase, release, progress, holds } = status
    const scheduled = phase === "scheduled"
    const waiting = phase === "installing" ? (status.awaitingCheck ?? null) : null
    async function run(action: () => Promise<unknown>) {
        setBusy(true)
        try {
            await action()
        } catch {
            toast.error("O aplicativo não aceitou o pedido", { description: "A situação mudou. Confira e tente de novo." })
        } finally {
            await refreshUpdates()
            setBusy(false)
        }
    }
    return (
        <div className="space-y-4">
            {outcome && (
                <section className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
                    <h3 className="text-sm font-semibold">{outcome.ending === "confirmed" ? `Atualizado para a versão ${outcome.version}` : `A versão ${outcome.version} não foi instalada`}</h3>
                    {outcome.ending === "confirmed" ? outcome.notes && <ReleaseNotes text={outcome.notes} /> : <p className="text-sm text-white/70">{failureLabel("unconfirmed")}</p>}
                </section>
            )}
            <section className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
                <div className="flex items-center gap-2" role="status">
                    <PhaseIcon phase={phase} />
                    <p className="font-medium">{waiting === null ? TITLES[phase] : "Esperando a verificação terminar para instalar"}</p>
                </div>
                {waiting !== null && <p className="text-sm text-white/70">Você ainda pode desistir: cancele aqui ou feche a janela.</p>}
                {status.failure && <p className="text-sm text-amber-300">{failureLabel(status.failure)}</p>}
                {progress && phase === "downloading" && (
                    <div className="space-y-1">
                        <Progress value={progress.received} max={progress.total || 1} className="h-2" role="progressbar" aria-label="Download da atualização" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.received} />
                        <p className="text-xs tabular-nums text-white/50">
                            {megabytes(progress.received)} de {megabytes(progress.total)}
                        </p>
                    </div>
                )}
                {holds.length > 0 && (
                    <div className="text-sm text-white/70">
                        <p>{phase === "download-held" ? "O download espera por:" : "Para atualizar, termine antes:"}</p>
                        <ul className="mt-1 list-disc pl-5">
                            {[...new Set(holds.map(holdLabel))].map((label) => (
                                <li key={label}>{label}</li>
                            ))}
                        </ul>
                    </div>
                )}
                {release && (
                    <div className="space-y-2 border-t border-white/10 pt-3">
                        <h3 className="text-sm font-semibold">
                            Versão {release.version} <span className="font-normal text-white/50">· {new Date(release.published).toLocaleDateString("pt-BR")}</span>
                        </h3>
                        <ReleaseNotes text={release.notes} />
                    </div>
                )}
            </section>
            {waiting !== null && (
                <Button variant="outline" disabled={busy} onClick={() => void run(() => cancelUpdateExit(waiting))}>
                    Cancelar atualização
                </Button>
            )}
            {phase !== "unavailable" && phase !== "installing" && (
                <div className="flex flex-wrap items-center gap-2">
                    {(phase === "ready" || phase === "install-held" || scheduled) && (
                        <Button disabled={busy || holds.length > 0} onClick={() => void run(() => requestUpdate("install-now"))}>
                            Atualizar agora
                        </Button>
                    )}
                    {scheduled ? (
                        <Button variant="outline" disabled={busy} onClick={() => void run(cancelUpdateSchedule)}>
                            Não atualizar ao sair
                        </Button>
                    ) : (
                        release && (
                            <Button variant="outline" disabled={busy} onClick={() => void run(() => requestUpdate("install-on-exit"))}>
                                Atualizar ao sair
                            </Button>
                        )
                    )}
                    {phase === "download-held" && holds.includes("metered") && (
                        <Button variant="outline" disabled={busy} onClick={() => void run(() => requestUpdate("download"))}>
                            Baixar mesmo assim
                        </Button>
                    )}
                    {!UNCHECKABLE.includes(phase) && (
                        <Button variant="outline" disabled={busy} onClick={() => void run(checkUpdate)}>
                            <RefreshCw aria-hidden />
                            {phase === "failed" ? "Tentar de novo" : "Verificar agora"}
                        </Button>
                    )}
                </div>
            )}
            {status.checkedAt !== null && <p className="text-xs text-white/50">Última verificação: {new Date(status.checkedAt).toLocaleString("pt-BR")}</p>}
        </div>
    )
}

/** Central de atualizações e avisos do Dndicas Desktop. Na web e na PWA não faz nada. */
export function DesktopUpdates() {
    const desktop = useDesktop()
    const supported = hasCapability("desktop.updates", desktop)
    const { status, outcome, open } = useDesktopUpdates()
    const concluded = useRef(false)
    const announced = useRef("")
    // Uma gravação a caminho do servidor se perderia com o fim do processo.
    useUpdateHold("editing", useIsMutating() > 0)

    useEffect(() => {
        if (isDesktop()) void connectDesktop()
    }, [])
    useEffect(() => (supported ? startUpdates() : undefined), [supported])

    const pending = status?.outcome ?? null
    const ready = status?.phase === "ready" ? status.release?.version : undefined
    useEffect(() => {
        // Nada aparece sobre a partida: `status` é lido de novo a cada poucos segundos, e o aviso sai depois dela.
        if (!status || currentHolds().includes("table")) return
        const action = { label: "Ver", onClick: () => showUpdates(true) }
        if (pending && !concluded.current) {
            concluded.current = true
            void acknowledgeUpdate().catch(() => undefined)
            if (pending.ending === "confirmed") toast.success(`Dndicas Desktop atualizado para a versão ${pending.version}`, { id: "desktop-update-outcome", action })
            else toast.warning("A atualização não foi concluída", { id: "desktop-update-outcome", description: failureLabel("unconfirmed"), action })
        }
        if (ready && announced.current !== ready && !open) {
            announced.current = ready
            toast(`A versão ${ready} está pronta para instalar`, { id: "desktop-update-ready", description: "Atualize agora ou ao sair, quando preferir.", action })
        }
    }, [status, pending, ready, open])

    if (!supported || desktop.status !== "ready") return null
    return (
        <GlassModal open={open} onOpenChange={showUpdates}>
            <GlassModalContent size="md">
                <GlassModalHeader className="mb-4">
                    <GlassModalTitle>Atualizações</GlassModalTitle>
                    <GlassModalDescription>
                        Dndicas Desktop {desktop.info.version} · canal {CHANNEL_LABELS[desktop.info.channel] ?? desktop.info.channel}
                    </GlassModalDescription>
                </GlassModalHeader>
                {status ? <UpdatePanel status={status} outcome={outcome} /> : <p className="text-sm text-white/70">{status === null ? "O aplicativo não informou a situação das atualizações." : "Consultando o aplicativo..."}</p>}
            </GlassModalContent>
        </GlassModal>
    )
}
