import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { GlassCard } from "@/components/ui/glass-card"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"
import { Input } from "@/core/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import type { Campaign } from "../../types"
import type { Detail } from "../../recordings/types"
import { failureLabels, transcriptLabels, type Transcript as Status, type TranscriptLine as Line } from "../../recordings/transcript-types"
import { buildTimeline } from "../../recordings/transcript-timeline"
import { MAX_LINE } from "../../recordings/transcript-chunking"
import { useLineHistory, useTranscript, useTranscriptCommand, useTranscriptLines, useTranscriptSearch, type LinesAnchor } from "../../hooks/useTranscript"
import { WindowBox } from "./History"
import type { PlayRequest } from "./Player"
import { TranscriptLine, parseRef, type LineSave } from "./TranscriptLine"

const UNAVAILABLE = "Mídia indisponível: áudio expirado/excluído. A transcrição continua disponível."

function headline(t: Status) {
    if (t.status === "none") return t.owner ? "Transcrição não iniciada" : "Sem transcrição"
    if (t.status === "running") return `Transcrevendo · ${t.done} de ${t.total} trechos${t.tracks ? ` · preparando ${t.tracks} faixa${t.tracks > 1 ? "s" : ""}` : ""}`
    if (t.status === "partial") return `Concluída com falhas · ${t.failed + t.expired + t.skipped} trechos`
    if (t.status === "disabled") return t.owner ? "Transcrição desligada na central" : "Sem transcrição"
    return transcriptLabels[t.status]
}

/** Seção "Transcrição" da página da sessão (DND-101). */
export function Transcript({ c, r, time, onPlay }: { c: Campaign; r: Detail; time: number; onPlay: (request: PlayRequest) => void }) {
    const status = useTranscript(c, r.id)
    const t = status.data
    const [term, setTerm] = useState(""),
        [hit, setHit] = useState(0),
        [anchor, setAnchor] = useState<LinesAnchor>(null),
        [focus, setFocus] = useState<string | null>(null),
        // Pedido de posicionamento numa ocorrência da busca: consumido ao rolar até ela ou substituído quando o player
        // assume a navegação (o destaque `focus` fica, mas não volta a ancorar a janela).
        [seek, setSeek] = useState<string | null>(null),
        [members, setMembers] = useState<string[]>([]),
        [uncertainOnly, setUncertainOnly] = useState(false),
        [follow, setFollow] = useState(true),
        [selected, setSelected] = useState<Map<string, number>>(new Map()),
        [history, setHistory] = useState<string | null>(null)
    const pages = useTranscriptLines(c, r.id, anchor, !!t && t.status !== "none")
    const search = useTranscriptSearch(c, r.id, term)
    const log = useLineHistory(c, r.id, history)
    const { pending, send } = useTranscriptCommand(c, r.id)
    const available = r.audioStatus === "available" && r.expiresAt > Date.now()
    const owner = !!t?.owner
    const all = useMemo(() => {
        const seen = new Map<string, Line>()
        for (const page of pages.data?.pages ?? []) for (const line of page.items) seen.set(line.id, line)
        return [...seen.values()]
    }, [pages.data])
    const shown = useMemo(
        () => all.filter((l) => (!members.length || members.includes(l.member)) && (!uncertainOnly || l.uncertain.length || (l.suggestion && !l.character))),
        [all, members, uncertainOnly],
    )
    // Cobertura conhecida das linhas carregadas: com páginas antes ou depois, a borda é a primeira ou a última fala.
    const coverage = useMemo(() => {
        if (!all.length) return null
        const first = Math.min(...all.map((l) => l.at)),
            last = Math.max(...all.map((l) => l.end))
        return { first, last, start: pages.hasPreviousPage ? first : (r.intervals[0]?.start ?? r.startedAt), end: pages.hasNextPage ? last : Number.POSITIVE_INFINITY }
    }, [all, pages.hasPreviousPage, pages.hasNextPage, r])
    const timeline = useMemo(
        () => buildTimeline(shown, r, { evidence: all, coverage: coverage ?? undefined, silenceFrom: coverage && pages.hasPreviousPage ? coverage.first + MAX_LINE : undefined }),
        [shown, all, coverage, r, pages.hasPreviousPage],
    )
    const active = useMemo(() => {
        let found: Line | undefined
        for (const l of shown) if (l.at <= time && time <= l.end) found = l
        return found?.id ?? null
    }, [shown, time])
    const people = useMemo(() => r.people.map(({ id, name, color }) => ({ id, name, color })), [r.people])
    const person = useMemo(() => new Map(people.map((p) => [p.id, p])), [people])
    const hits = search.data ?? []

    useEffect(() => {
        if (!follow || !active) return
        document.getElementById("line-" + active)?.scrollIntoView?.({ block: "nearest" })
    }, [active, follow])
    // Acompanhar reprodução: o player saiu da janela carregada (salto ou reprodução contínua), então carrega a janela do
    // horário. Só reage ao tempo que mudou: com o player parado, a janela aberta por uma ocorrência da busca fica.
    const moved = useRef(time)
    useEffect(() => {
        if (moved.current === time) return
        if (!follow || !coverage || pages.isFetching) return
        moved.current = time
        if ((pages.hasPreviousPage && time < coverage.first) || (pages.hasNextPage && time > coverage.last)) {
            setSeek(null)
            setAnchor({ at: time })
        }
    }, [follow, coverage, time, pages.isFetching, pages.hasPreviousPage, pages.hasNextPage])
    useEffect(() => {
        if (!seek) return
        const el = document.getElementById("line-" + seek)
        if (el) {
            el.scrollIntoView?.({ block: "center" })
            setSeek(null)
        } else if (!pages.isFetching && !(anchor && "line" in anchor && anchor.line === seek)) setAnchor({ line: seek })
    }, [seek, all, pages.isFetching, anchor])
    function goTo(index: number) {
        if (!hits.length) return
        const next = (index + hits.length) % hits.length
        setHit(next)
        setFocus(hits[next]!.id)
        setSeek(hits[next]!.id)
    }
    const play = useCallback(
        (line: Line, solo: boolean) => onPlay({ at: line.at, until: line.end + 300, solo: solo ? line.track : undefined, nonce: Date.now() }),
        [onPlay],
    )
    const select = useCallback(
        (line: Line, on: boolean) =>
            setSelected((prev) => {
                const next = new Map(prev)
                if (on) next.set(line.id, line.revision ?? 0)
                else next.delete(line.id)
                return next
            }),
        [],
    )
    const save = useCallback(
        (line: Line, patch: LineSave, revision: number, done: () => void) => send(`/lines/${encodeURIComponent(line.id)}`, "PATCH", { revision, ...patch }, done),
        [send],
    )
    const openHistory = useCallback((line: Line) => setHistory(line.id), [])
    if (status.isError) return <GlassCard className="p-5">Transcrição indisponível. Atualize a página.</GlassCard>
    if (!t) return <GlassCard className="p-5">Carregando transcrição…</GlassCard>
    const batch = [...selected].map(([id, revision]) => ({ id, revision }))
    const canStart = owner && available && c.status === "active" && ["none", "disabled", "limit", "failed"].includes(t.status) && t.agent?.available
    const canRetry = owner && available && c.status === "active" && (t.failed > 0 || t.skipped > 0) && !["queued", "running"].includes(t.status)
    return (
        <GlassCard className="space-y-4 p-5">
            <header className="space-y-2">
                <h2 className="font-semibold">Transcrição</h2>
                <p role="status">{headline(t)}</p>
                {owner && t.failures?.map((f) => (
                    <p key={f.code} className="text-xs text-muted-foreground">
                        {failureLabels[f.code] ?? f.code}: {f.count}
                    </p>
                ))}
                {owner && t.agent && !t.agent.available && t.agent.reason && <p className="text-xs text-muted-foreground">{t.agent.reason}</p>}
                {!owner && t.message && <p className="text-xs text-muted-foreground">{t.message}</p>}
                {!available && <p>{UNAVAILABLE}</p>}
                <div className="flex flex-wrap gap-2">
                    {canStart && (
                        <Button disabled={pending} onClick={() => send("", "POST", { revision: t.revision })}>
                            Transcrever sessão
                        </Button>
                    )}
                    {canRetry && (
                        <Button variant="outline" disabled={pending} onClick={() => send("/retry", "POST", { revision: t.revision })}>
                            Tentar de novo
                        </Button>
                    )}
                </div>
            </header>
            {t.status !== "none" && (
                <>
                    <div className="flex flex-wrap items-center gap-2">
                        <Input
                            aria-label="Buscar na transcrição"
                            placeholder="Buscar na transcrição"
                            className="max-w-xs"
                            value={term}
                            onChange={(e) => {
                                setTerm(e.target.value)
                                setHit(0)
                                setFocus(null)
                                setSeek(null)
                            }}
                        />
                        {term.trim().length >= 2 && (
                            <>
                                <span className="text-xs tabular-nums" aria-live="polite">
                                    {hits.length ? `${hit + 1} de ${hits.length}` : search.isFetching ? "Buscando…" : "Nenhuma ocorrência"}
                                </span>
                                <Button variant="ghost" size="sm" aria-label="Ocorrência anterior" disabled={!hits.length} onClick={() => goTo(hit - 1)}>
                                    ↑
                                </Button>
                                <Button variant="ghost" size="sm" aria-label="Próxima ocorrência" disabled={!hits.length} onClick={() => goTo(hits.length && focus ? hit + 1 : 0)}>
                                    ↓
                                </Button>
                            </>
                        )}
                    </div>
                    {people.length > 1 && (
                        <GlassSelector
                            mode="multi"
                            value={members}
                            onChange={(v) => setMembers(Array.isArray(v) ? v : [v])}
                            options={people.map((p) => ({ value: p.id, label: p.name }))}
                            layoutId="transcript-people"
                        />
                    )}
                    <div className="flex flex-wrap gap-4 text-sm">
                        <label className="flex items-center gap-2">
                            <Checkbox checked={follow} onCheckedChange={(v) => setFollow(v === true)} />
                            Acompanhar reprodução
                        </label>
                        {owner && (
                            <label className="flex items-center gap-2">
                                <Checkbox checked={uncertainOnly} onCheckedChange={(v) => setUncertainOnly(v === true)} />
                                Somente incertas
                            </label>
                        )}
                    </div>
                    {owner && batch.length > 0 && c.status === "active" && (
                        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 p-2 text-sm">
                            <span>{batch.length} selecionada(s)</span>
                            <Select
                                value=""
                                onValueChange={(v) =>
                                    send("/lines/attribution", "POST", { lines: batch, character: parseRef(v) }, () => setSelected(new Map()))
                                }
                            >
                                <SelectTrigger aria-label="Atribuir a" className="w-48">
                                    <SelectValue placeholder="Atribuir a…" />
                                </SelectTrigger>
                                <SelectContent>
                                    <SelectItem value="none">Personagem não identificado</SelectItem>
                                    {(t.candidates ?? []).map((x) => (
                                        <SelectItem key={`${x.kind}:${x.id ?? ""}`} value={`${x.kind}:${x.id ?? ""}`}>
                                            {x.label}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                            <Button size="sm" variant="outline" disabled={pending} onClick={() => send("/lines/attribution", "POST", { lines: batch, confirm: true }, () => setSelected(new Map()))}>
                                Confirmar sugestões
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setSelected(new Map())}>
                                Limpar seleção
                            </Button>
                        </div>
                    )}
                    {pages.hasPreviousPage && (
                        <Button variant="ghost" disabled={pages.isFetchingPreviousPage} onClick={() => void pages.fetchPreviousPage()}>
                            Carregar falas anteriores
                        </Button>
                    )}
                    <div className="space-y-2">
                        {pages.isLoading && <p>Carregando falas…</p>}
                        {pages.isError && <p>Não foi possível carregar as falas.</p>}
                        {!pages.isLoading && !shown.length && <p>{all.length ? "Nenhuma fala com estes filtros." : t.status === "done" ? "Nenhuma fala detectada." : "Nenhuma fala transcrita ainda."}</p>}
                        {timeline.map((item) =>
                            item.type === "lines" ? (
                                <div key={item.key} className={item.lines.length > 1 ? "grid gap-2 sm:grid-cols-2" : ""} aria-label={item.lines.length > 1 ? "Falas simultâneas" : undefined} role={item.lines.length > 1 ? "group" : undefined}>
                                    {item.lines.map((line) => (
                                        <TranscriptLine
                                            key={line.id}
                                            line={line}
                                            person={person.get(line.member)}
                                            owner={owner && c.status === "active"}
                                            available={available}
                                            active={active === line.id}
                                            focused={focus === line.id}
                                            term={term}
                                            selected={selected.has(line.id)}
                                            solo={item.lines.length > 1}
                                            startedAt={r.startedAt}
                                            people={people}
                                            candidates={t.candidates ?? []}
                                            pending={pending}
                                            onPlay={play}
                                            onSelect={select}
                                            onSave={save}
                                            onHistory={openHistory}
                                        />
                                    ))}
                                </div>
                            ) : (
                                <p key={item.key} role="separator" className="text-center text-xs text-muted-foreground">
                                    {item.label}
                                </p>
                            ),
                        )}
                    </div>
                    {pages.hasNextPage && (
                        <Button variant="ghost" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
                            Carregar mais falas
                        </Button>
                    )}
                </>
            )}
            {history && (
                <WindowBox title="Histórico da fala" close={() => setHistory(null)}>
                    {log.isLoading && <p>Carregando…</p>}
                    {log.data && !log.data.length && <p>Sem correções.</p>}
                    {log.data?.map((e) => (
                        <div key={e.id} className="space-y-1 border-b border-white/10 pb-2">
                            <p className="text-xs text-muted-foreground">
                                {new Date(e.at).toLocaleString("pt-BR")} · {e.actor}
                            </p>
                            {e.changes.map((ch) => (
                                <p key={ch.field}>
                                    {ch.field === "text" ? "Texto" : ch.field === "speaker" ? "Falante" : "Personagem"}: {(ch.field === "speaker" ? person.get(ch.before ?? "")?.name : ch.before) ?? "—"} →{" "}
                                    {(ch.field === "speaker" ? person.get(ch.after ?? "")?.name : ch.after) ?? "—"}
                                </p>
                            ))}
                        </div>
                    ))}
                </WindowBox>
            )}
        </GlassCard>
    )
}
