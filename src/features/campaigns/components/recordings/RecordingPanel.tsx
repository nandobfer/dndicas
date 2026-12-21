"use client"
import { createContext, useContext, useState, useEffect, type ReactNode } from "react"
import { toast } from "sonner"
import { Mic, Pause, CircleDot } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/core/ui/input"
import { History, WindowBox } from "./History"
import type { Campaign } from "../../types"
import { useCommand, useRecordings } from "../../hooks/useRecordings"
import { clock, labels, type Current } from "../../recordings/types"
const Context = createContext<{
    c: Campaign
    q: ReturnType<typeof useRecordings<Current>>
} | null>(null)
export function RecordingProvider({ campaign: c, children }: { campaign: Campaign; children: ReactNode }) {
    const q = useRecordings<Current>(c, "/current")
    return <Context.Provider value={{ q, c }}>{children}</Context.Provider>
}
export function RecordingPanel({ compact = false }: { compact?: boolean }) {
    const ctx = useContext(Context)
    if (!ctx) return null
    const { q, c } = ctx
    return q.data ? (
        <Panel
            key={q.data.value.id ?? "idle"}
            c={c}
            current={q.data.value}
            received={q.data.received}
            compact={compact}
            uncertain={q.isError}
        />
    ) : (
        <span className="text-xs">{q.isError ? "Não foi possível confirmar a gravação." : "Verificando gravação…"}</span>
    )
}
export function Panel({
    c,
    current: r,
    received,
    compact,
    uncertain,
}: {
    c: Campaign
    current: Current
    received: number
    compact: boolean
    uncertain: boolean
}) {
    const [open, set] = useState(false),
        [dialog, show] = useState(""),
        [title, name] = useState(""),
        [at, mark] = useState(0),
        [now, tick] = useState(() => performance.now()),
        { pending, send } = useCommand(c)
    useEffect(() => {
        if (!r.since) return
        const t = setInterval(() => tick(performance.now()), 500)
        return () => clearInterval(t)
    }, [r.since])
    const status = r.status,
        active = status === "recording",
        paused = status === "paused",
        path = "/" + r.id + "/",
        close = () => show("")
    const indicator = (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums">
            {paused ? (
                <Pause className="size-4 text-amber-400" />
            ) : status ? (
                <CircleDot className="size-4 text-red-500" />
            ) : (
                <Mic className="size-4" />
            )}
            {status ? labels[status] : "Gravação da sessão"} {status && clock(r.elapsed + (r.since ? Math.max(0, now - received) : 0))}
            {active && r.waiting && " · Aguardando áudio"}
            {r.warning && " · Verificando falha"}
            {uncertain && " · Reconectando…"}
        </span>
    )
    const contents = (
        <div className="space-y-2 border-t pt-3 text-sm">
            {indicator}
            <p className="text-muted-foreground">
                {paused
                    ? "O áudio não está sendo gravado."
                    : active
                      ? "Esta sessão está sendo gravada. O mestre registra o áudio dos microfones da chamada."
                      : status === "pausing" || status === "finalizing"
                        ? "Aguarde a confirmação da interrupção da captura."
                        : status
                          ? "Preparando a captura dos microfones da chamada."
                          : "O mestre pode registrar o áudio da chamada."}
            </p>
            <div className="flex flex-wrap gap-2">
                {r.owner && (
                    <fieldset disabled={pending || uncertain} className="flex flex-wrap gap-2">
                        {!status && (
                            <Button size="sm" onClick={() => show("Iniciar gravação")}>
                                Iniciar gravação
                            </Button>
                        )}
                        {active && (
                            <>
                                <Button size="sm" onClick={() => send(path + "pause", r.revision)}>
                                    Pausar
                                </Button>
                                <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => {
                                        mark(Math.round(r.now + performance.now() - received))
                                        name("")
                                        show("Marcar momento")
                                    }}
                                >
                                    Marcar momento
                                </Button>
                            </>
                        )}
                        {paused && (
                            <Button size="sm" onClick={() => send(path + "resume", r.revision)}>
                                Retomar
                            </Button>
                        )}
                        {status && status !== "finalizing" && (
                            <Button size="sm" variant="outline" onClick={() => show("Encerrar gravação")}>
                                Encerrar
                            </Button>
                        )}
                    </fieldset>
                )}
                <History campaign={c} />
            </div>
        </div>
    )
    const marker = dialog === "Marcar momento",
        start = dialog === "Iniciar gravação"
    return (
        <>
            {compact ? (
                <>
                    <Button className="h-auto max-w-full whitespace-normal py-2" size="sm" variant="outline" onClick={() => set(true)}>
                        {indicator}
                    </Button>
                    {open && (
                        <WindowBox title="Gravação da sessão" close={() => set(false)}>
                            {contents}
                        </WindowBox>
                    )}
                </>
            ) : (
                contents
            )}
            {dialog && (
                <WindowBox title={dialog} close={close}>
                    <h3 className="font-semibold">
                        {dialog}
                        {!marker && "?"}
                    </h3>
                    {marker ? (
                        <Input
                            aria-label="Título opcional"
                            placeholder="Título opcional"
                            maxLength={100}
                            value={title}
                            onChange={(e) => name(e.target.value)}
                        />
                    ) : (
                        <p>
                            {start
                                ? `Somente o áudio dos microfones será registrado. Todos verão o aviso. Prazo atual: ${r.days} dias após o encerramento.`
                                : "A chamada continuará normalmente. O áudio será preparado para reprodução."}{" "}
                            A sessão começa privada para o mestre.
                        </p>
                    )}
                    <Button variant="ghost" onClick={close}>
                        Cancelar
                    </Button>
                    <Button
                        disabled={pending || uncertain}
                        onClick={() =>
                            send(start ? "" : path + (marker ? "markers" : "end"), r.revision, marker ? { title, at } : {}, () => {
                                close()
                                if (marker) toast.success("Momento marcado.")
                            })
                        }
                    >
                        {dialog}
                    </Button>
                </WindowBox>
            )}
        </>
    )
}
