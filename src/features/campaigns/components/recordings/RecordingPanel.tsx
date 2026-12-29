"use client"
import { createContext, useContext, useState, useEffect, type ReactNode } from "react"
import { toast } from "sonner"
import { AnimatePresence } from "framer-motion"
import { AlertCircle, Bookmark, CircleDot, Loader2, Mic, Pause, Play, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { CommandButton, TableWindow, TextField, WindowFooter, WindowSection, WindowSkeleton, WindowState } from "../window"
import { History } from "./History"
import { useHeaderAlert } from "../../table/header-alerts"
import type { Campaign } from "../../types"
import { useCommand, useRecordings } from "../../hooks/useRecordings"
import { clock, labels, type Current } from "../../recordings/types"
import { useUpdateHold } from "@/features/desktop/update-activity"
const Context = createContext<{
    c: Campaign
    q: ReturnType<typeof useRecordings<Current>>
} | null>(null)
export function RecordingProvider({ campaign: c, children }: { campaign: Campaign; children: ReactNode }) {
    const q = useRecordings<Current>(c, "/current")
    useUpdateHold("recording", !!q.data?.value.status)
    return <Context.Provider value={{ q, c }}>{children}</Context.Provider>
}
export function RecordingPanel({ compact = false }: { compact?: boolean }) {
    const ctx = useContext(Context)
    if (!ctx) return null
    const { q, c } = ctx
    return (
        <Panel
            c={c}
            current={q.data?.value}
            received={q.data?.received ?? 0}
            compact={compact}
            uncertain={q.isError}
            retry={() => void q.refetch()}
        />
    )
}
/** Antes da primeira resposta: ninguém é tratado como mestre, e nenhum comando aparece. */
const unknown: Current = { owner: false, revision: 0, now: 0, days: 0, elapsed: 0 }
export function Panel({
    c,
    current,
    received,
    compact,
    uncertain,
    retry,
}: {
    c: Campaign
    /** Ausente até a primeira resposta do servidor. */
    current?: Current
    received: number
    compact: boolean
    uncertain: boolean
    retry?: () => void
}) {
    const r = current ?? unknown
    const [open, set] = useState(false),
        [attention, call] = useState(0),
        [dialog, show] = useState(""),
        [title, name] = useState(""),
        [at, mark] = useState(0),
        [now, tick] = useState(() => performance.now()),
        { pending, send } = useCommand(c)
    // Outra gravação começou ou esta terminou: a confirmação em aberto era da anterior. A janela continua aberta.
    const [shown, change] = useState(r.id)
    if (shown !== r.id) {
        change(r.id)
        show("")
    }
    useEffect(() => {
        if (!r.since) return
        const t = setInterval(() => tick(performance.now()), 500)
        return () => clearInterval(t)
    }, [r.since])
    const status = r.status,
        active = status === "recording",
        paused = status === "paused",
        path = "/" + r.id + "/",
        busy = pending || uncertain,
        close = () => show("")
    useHeaderAlert("recording", compact && status && (active ? "Esta sessão está sendo gravada" : labels[status]), active)
    const indicator = (
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums">
            {!current && uncertain ? (
                <AlertCircle className="size-4 text-red-300" aria-hidden />
            ) : paused ? (
                <Pause className="size-4 text-amber-400" aria-hidden />
            ) : status ? (
                <CircleDot className="size-4 text-red-500" aria-hidden />
            ) : (
                <Mic className="size-4" aria-hidden />
            )}
            {status ? labels[status] : "Gravação da sessão"} {status && clock(r.elapsed + (r.since ? Math.max(0, now - received) : 0))}
            {active && r.waiting && " · Aguardando áudio"}
            {r.warning && " · Verificando falha"}
            {current ? uncertain && " · Reconectando…" : uncertain ? " · Falha ao verificar" : " · Verificando…"}
        </span>
    )
    const explanation = (
        <p className="text-xs text-muted-foreground">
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
    )
    const actions = r.owner && (
        <div className="flex flex-wrap gap-2">
            {!status && (
                <CommandButton busy={busy} onClick={() => show("Iniciar gravação")}>
                    <CircleDot aria-hidden />
                    Iniciar gravação
                </CommandButton>
            )}
            {active && (
                <>
                    <CommandButton busy={busy} onClick={() => send(path + "pause", r.revision)}>
                        <Pause aria-hidden />
                        Pausar
                    </CommandButton>
                    <CommandButton
                        busy={busy}
                        variant="outline"
                        onClick={() => {
                            mark(Math.round(r.now + performance.now() - received))
                            name("")
                            show("Marcar momento")
                        }}
                    >
                        <Bookmark aria-hidden />
                        Marcar momento
                    </CommandButton>
                </>
            )}
            {paused && (
                <CommandButton busy={busy} onClick={() => send(path + "resume", r.revision)}>
                    <Play aria-hidden />
                    Retomar
                </CommandButton>
            )}
            {status && status !== "finalizing" && (
                <CommandButton busy={busy} variant="outline" onClick={() => show("Encerrar gravação")}>
                    <Square aria-hidden />
                    Encerrar
                </CommandButton>
            )}
        </div>
    )
    const state = (
        <WindowState
            loading={!current}
            skeleton={<WindowSkeleton label="Verificando gravação…" rows={1} className="h-9" />}
            error={!current && uncertain && "Não foi possível confirmar a gravação."}
            retry={retry}
        >
            {explanation}
            {actions}
        </WindowState>
    )
    const marker = dialog === "Marcar momento",
        start = dialog === "Iniciar gravação"
    const confirm = () =>
        send(start ? "" : path + (marker ? "markers" : "end"), r.revision, marker ? { title, at } : {}, () => {
            close()
            if (marker) toast.success("Momento marcado.")
        })
    return (
        <>
            {compact ? (
                <>
                    <Button
                        className="h-auto max-w-full whitespace-normal py-2"
                        size="sm"
                        variant="outline"
                        aria-haspopup="dialog"
                        aria-expanded={open}
                        onClick={() => {
                            set(true)
                            call((count) => count + 1)
                        }}
                    >
                        {indicator}
                    </Button>
                    <AnimatePresence>
                        {open && (
                            <TableWindow key="recording" title="Gravação da sessão" size="recording" attention={attention} close={() => set(false)}>
                                <WindowSection title="Agora" Icon={Mic}>
                                    {indicator}
                                    {state}
                                </WindowSection>
                                <History campaign={c} />
                            </TableWindow>
                        )}
                    </AnimatePresence>
                </>
            ) : (
                <div className="space-y-2 border-t pt-3 text-sm">
                    {indicator}
                    {state}
                    <History campaign={c} />
                </div>
            )}
            <AnimatePresence>
                {dialog && (
                    <TableWindow key={dialog} front title={dialog} size="confirm" close={close}>
                        <form
                            className="flex grow flex-col gap-3"
                            onSubmit={(e) => {
                                e.preventDefault()
                                if (!busy) confirm()
                            }}
                        >
                            <h3 className="font-semibold">
                                {dialog}
                                {!marker && "?"}
                            </h3>
                            {marker ? (
                                <TextField
                                    label="Título opcional"
                                    hint="Vale o instante em que você abriu esta janela."
                                    maxLength={100}
                                    value={title}
                                    onChange={(e) => name(e.target.value)}
                                />
                            ) : (
                                <p className="text-muted-foreground">
                                    {start
                                        ? `Somente o áudio dos microfones será registrado. Todos verão o aviso. Prazo atual: ${r.days} dias após o encerramento.`
                                        : "A chamada continuará normalmente. O áudio será preparado para reprodução."}{" "}
                                    A sessão começa privada para o mestre.
                                </p>
                            )}
                            <WindowFooter sticky>
                                <Button type="button" size="sm" variant="ghost" onClick={close}>
                                    Cancelar
                                </Button>
                                <CommandButton type="submit" busy={busy}>
                                    {pending && <Loader2 className="animate-spin" aria-hidden />}
                                    {dialog}
                                </CommandButton>
                            </WindowFooter>
                        </form>
                    </TableWindow>
                )}
            </AnimatePresence>
        </>
    )
}
