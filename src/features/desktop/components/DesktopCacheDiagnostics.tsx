"use client"

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import type { Stats } from "@/features/vtt-engine/diagnostics"
import type { MapCacheStatus } from "../cache-contract"
import { desktopUsage, type DesktopUsageReport, type NativeStop } from "../cache-telemetry"
import { clearStoredMaps, hasCapability, readMapCacheStatus, useDesktop } from "../runtime"
import { Rows } from "./Rows"

const REFRESH_MS = 5_000
const NONE = "Ainda não medido"
const stops: Record<NativeStop, string> = {
    failure: "O motor nativo não respondeu e ficou desligado até a página ser recarregada. O mapa segue pelo WASM ou pelo clássico.",
    divergence: "O motor nativo respondeu diferente do motor da página e ficou desligado até ela ser recarregada.",
}
const count = (value: number) => value.toLocaleString("pt-BR")
const size = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`
const ms = (value: number) => `${value.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} ms`
const mean = (stats: Stats | null) => (stats ? `${ms(stats.total / stats.count)} · ${ms(stats.p95)}` : NONE)
const sum = (values: Record<string, number>) => Object.values(values).reduce((total, value) => total + value, 0)

const storageRows = ({ bytes, limit, files, pending, discards, faults, late }: MapCacheStatus): [string, string][] => [
    ["Espaço ocupado · limite atual", `${size(bytes)} · ${limit === null ? "Indisponível" : size(limit)}`],
    ["Arquivos guardados", count(files)],
    ["Descartes por troca · espaço · prazo", `${count(discards.replaced)} · ${count(discards.space)} · ${count(discards.expired)}`],
    ["Descartes por corrupção · acesso · limpeza", `${count(discards.corrupt)} · ${count(discards.revoked)} · ${count(discards.cleared)}`],
    ["Falhas de leitura · gravação · integridade", `${count(faults.read)} · ${count(faults.write)} · ${count(faults.integrity)}`],
    ["Falhas por falta de espaço · índice", `${count(faults.space)} · ${count(faults.index)}`],
    ["Gravações atrasadas descartadas", count(late)],
    ...(pending ? [["Arquivos à espera de remoção", count(pending)] as [string, string]] : []),
]
const readingRows = ({ outcomes, faults, eligible, rate, received, reused, reads, lost }: DesktopUsageReport): [string, string][] => [
    ["Consultas nesta página · elegíveis concluídas", `${count(sum(outcomes))} · ${count(eligible)}`],
    ["Reaproveitados · baixados", `${count(outcomes.hit)} · ${count(outcomes.miss)}`],
    ["Taxa de reaproveitamento", rate === null ? (sum(outcomes) ? "Sem consulta elegível concluída" : NONE) : rate.toLocaleString("pt-BR", { style: "percent", maximumFractionDigits: 1 })],
    ["Recusados · com falha · cancelados", `${count(outcomes.refused)} · ${count(outcomes.failed)} · ${count(outcomes.cancelled)}`],
    ["Recebido pela rede · lido do disco", `${size(received)} · ${size(reused)}`],
    ["Leitura do disco (média · p95)", mean(reads)],
    ["Vezes em que o cache não ajudou", count(sum(faults))],
    ...(lost ? [["Medições perdidas", count(lost)] as [string, string]] : []),
]
const engineRows = ({ native, compute, wasm, answers, used, late, failed, different }: DesktopUsageReport["engine"]): [string, string][] => [
    ["Contas comparadas nos dois motores", count(wasm?.count ?? 0)],
    ["Rust nativo com a comunicação (média · p95)", mean(native)],
    ["Rust nativo, só a conta (média · p95)", mean(compute)],
    ["Rust WASM (média · p95)", mean(wasm)],
    ["Todas as respostas nativas, com ou sem par", count(answers?.count ?? 0)],
    ["Tempo de todas as respostas (média · p95)", mean(answers)],
    ["Respostas nativas usadas · descartadas", `${count(used)} · ${count(late)}`],
    ["Falhas · divergências", `${count(failed)} · ${count(different)}`],
]

type Notice = { text: string; retry?: boolean }

/** Cache de mapas e motor nativo do aplicativo. Tudo é medido e mostrado só neste computador. */
export function DesktopCacheDiagnostics() {
    const desktop = useDesktop()
    const usage = useSyncExternalStore(desktopUsage.subscribe, desktopUsage.snapshot, desktopUsage.snapshot)
    return (
        <>
            {hasCapability("desktop.mapCache", desktop) && <Storage usage={usage} />}
            {hasCapability("desktop.nativeEngine", desktop) && (
                <section aria-label="Planejamento de mapas" className="space-y-2">
                    <h4 className="text-xs font-semibold">Planejamento de mapas</h4>
                    <Rows rows={engineRows(usage.engine)} />
                    <p className="text-xs text-muted-foreground">
                        {usage.engine.stopped
                            ? stops[usage.engine.stopped]
                            : usage.engine.native && usage.engine.wasm
                              ? "O nativo só é usado nos tamanhos de mapa em que custa menos que o WASM, contando a comunicação com o aplicativo."
                              : "Ainda não há medições suficientes. Abra um mapa grande para comparar."}
                    </p>
                </section>
            )}
        </>
    )
}

function Storage({ usage }: { usage: DesktopUsageReport }) {
    const [status, setStatus] = useState<MapCacheStatus | null>()
    const [asking, ask] = useState(false)
    const [clearing, setClearing] = useState(false)
    const [notice, tell] = useState<Notice>()
    const button = useRef<HTMLButtonElement>(null)
    /** Uma leitura pedida antes da limpeza não pode desfazer o resultado dela. */
    const turn = useRef(0)
    const read = useCallback(() => {
        const own = ++turn.current
        const show = (value: MapCacheStatus | null) => {
            if (own === turn.current) setStatus(value)
        }
        void readMapCacheStatus().then(show, () => show(null))
    }, [])
    useEffect(() => {
        read()
        const timer = setInterval(() => document.hidden || read(), REFRESH_MS)
        return () => clearInterval(timer)
    }, [read])
    async function clear() {
        setClearing(true)
        tell(undefined)
        const own = ++turn.current
        try {
            const left = await clearStoredMaps()
            if (own === turn.current) setStatus(left)
            tell(left.pending || !left.available ? { text: "Não foi possível limpar todos os arquivos. O que sobrou não é mais usado.", retry: true } : { text: "Cache limpo." })
        } catch {
            tell({ text: "Não foi possível limpar o cache.", retry: true })
        } finally {
            setClearing(false)
            ask(false)
        }
    }
    return (
        <section aria-label="Cache de mapas" className="space-y-2">
            <h4 className="text-xs font-semibold">Cache de mapas</h4>
            {status ? <Rows rows={storageRows(status)} /> : null}
            <Rows rows={readingRows(usage)} />
            <p className="text-xs text-muted-foreground">
                {status === undefined
                    ? "Consultando o armazenamento…"
                    : !status?.available
                      ? "Cache indisponível. Os mapas são baixados a cada abertura."
                      : !status.files
                        ? "Cache vazio."
                        : "Os arquivos ficam cifrados e só abrem depois que o servidor confirma o seu acesso."}
            </p>
            <Button ref={button} size="sm" variant="outline" disabled={clearing} onClick={() => ask(true)}>
                <Trash2 /> {notice?.retry ? "Tentar novamente" : "Limpar cache de mapas"}
            </Button>
            <p role="status" className="text-xs">
                {clearing ? "Limpando cache…" : notice?.text}
            </p>
            <ConfirmDialog
                open={asking}
                onOpenChange={ask}
                title="Limpar o cache de mapas?"
                description="Os mapas armazenados neste computador serão removidos. Eles serão baixados novamente quando você abrir uma cena autorizada. A campanha não será alterada."
                confirmLabel="Limpar cache"
                variant="destructive"
                pending={clearing}
                onConfirm={() => void clear()}
                onCloseAutoFocus={(event) => {
                    event.preventDefault()
                    button.current?.focus()
                }}
            />
        </section>
    )
}
