import { useEffect, useRef, useState, useEffectEvent } from "react"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"
import { withBasePath } from "@/lib/base-path"
import { clock, type Detail } from "../../recordings/types"
export function position(r: Detail, at: number, skip: boolean) {
    if (!skip) return Math.min(at, r.endedAt)
    const interval = r.intervals.find((x) => x.end! > at)
    return interval ? Math.max(interval.start, at) : r.endedAt
}
/**
 * Pedido de reprodução vindo da transcrição (DND-101): posiciona, toca e pausa em `until`; `solo` ouve só a faixa
 * (segmento) de onde a fala foi transcrita, que não muda quando o mestre corrige o falante.
 */
export type PlayRequest = { at: number; until?: number; solo?: string; nonce: number }
export function Player({ r, campaign, request, onTime }: { r: Detail; campaign: string; request?: PlayRequest; onTime?: (at: number) => void }) {
    const [time, set] = useState(r.startedAt),
        [playing, play] = useState(false),
        [skip, toggle] = useState(true),
        [volume, adjust] = useState(1),
        [muted, mute] = useState<string[]>([]),
        [message, warn] = useState("")
    const tracks = useRef(new Map<string, HTMLAudioElement>()),
        cursor = useRef(time),
        excerpt = useRef<{ until?: number; solo?: string } | null>(null),
        available = r.audioStatus === "available"
    const seek = (value: number) => {
        cursor.current = Math.max(r.startedAt, Math.min(value, r.endedAt))
        set(cursor.current)
    }
    const percent = (v: number) => (100 * (v - r.startedAt)) / Math.max(1, r.endedAt - r.startedAt) + "%"
    const settings = useEffectEvent(() => ({ muted, volume, skip }))
    const report = useEffectEvent((at: number) => onTime?.(at))
    const tick = Math.floor(time / 250)
    useEffect(() => report(tick * 250), [tick])
    const start = useEffectEvent(() => {
        if (!request || !available) return
        excerpt.current = { until: request.until, solo: request.solo }
        seek(request.at)
        play(true)
    })
    // O nonce repete o mesmo trecho a cada clique.
    useEffect(() => start(), [request?.nonce, available])
    useEffect(() => {
        if (!playing || !available) return
        const audio = tracks.current
        let previous = performance.now(),
            loading = false
        function tick() {
            const { muted, volume, skip } = settings()
            const now = performance.now(),
                at = position(r, cursor.current + (loading ? 0 : now - previous), skip)
            previous = now
            seek(at)
            const part = excerpt.current
            if (at >= r.endedAt || Date.now() >= r.expiresAt || (part?.until !== undefined && at >= part.until)) {
                excerpt.current = null
                play(false)
                return
            }
            const selected = r.segments.filter(
                (s) => !s.gap && s.start <= at && at < s.end && !muted.includes(s.member) && (!part?.solo || s.id === part.solo),
            )
            for (const [id, a] of audio)
                if (!selected.some((s) => s.id === id)) {
                    a.pause()
                    a.removeAttribute("src")
                    a.load()
                    audio.delete(id)
                }
            loading = false
            for (const s of selected) {
                let a = audio.get(s.id)
                if (!a) {
                    a = new Audio(withBasePath(`/api/campaigns/${campaign}/recordings/${r.id}/segments/${s.id}/audio`))
                    audio.set(s.id, a)
                }
                if (a.error) {
                    warn("Áudio indisponível. Verifique seu acesso.")
                    play(false)
                    return
                }
                a.volume = volume
                a.muted = volume === 0
                const offset = (at - s.start) / 1000
                if (a.readyState && !a.seeking && Math.abs(a.currentTime - offset) > 0.15) a.currentTime = offset
                if (!a.ended && (a.readyState < 3 || a.seeking)) loading = true
            }
            warn(loading ? "Carregando áudio…" : "")
            for (const [id, a] of audio)
                if (loading) a.pause()
                else if (a.paused && !a.ended)
                    void a.play().catch(() => {
                        if (audio.get(id) === a && !loading) {
                            warn("Toque para tentar reproduzir novamente.")
                            play(false)
                        }
                    })
        }
        tick()
        const timer = setInterval(tick, 60)
        return () => {
            clearInterval(timer)
            for (const a of audio.values()) {
                a.pause()
                a.removeAttribute("src")
                a.load()
            }
            audio.clear()
        }
    }, [playing, available, r, campaign])
    return (
        <>
            {available && (
                <>
                    <div className="flex flex-wrap items-center gap-3">
                        <Button
                            onClick={() => {
                                excerpt.current = null
                                if (time >= r.endedAt) seek(r.startedAt)
                                play(!playing)
                            }}
                        >
                            {playing ? "Pausar" : "Reproduzir"}
                        </Button>
                        {[-10, 10].map((n) => (
                            <Button key={n} variant="outline" onClick={() => seek(time + n * 1000)}>
                                {n > 0 ? "+" : ""}
                                {n}s
                            </Button>
                        ))}
                        <span className="tabular-nums">
                            {clock(time - r.startedAt)} / {clock(r.endedAt - r.startedAt)}
                        </span>
                        <label>
                            Volume{" "}
                            <input
                                type="range"
                                className="accent-primary"
                                min={0}
                                max={1}
                                step={0.01}
                                value={volume}
                                onChange={(e) => adjust(+e.target.value)}
                            />
                        </label>
                        <label className="flex gap-2">
                            <Checkbox checked={skip} onCheckedChange={(v) => toggle(v === true)} />
                            Pular pausas
                        </label>
                    </div>
                    <p role="status">{message}</p>
                    <input
                        aria-label="Posição na sessão"
                        type="range"
                        className="w-full accent-primary"
                        min={r.startedAt}
                        max={r.endedAt}
                        value={time}
                        onChange={(e) => seek(+e.target.value)}
                    />
                </>
            )}
            <div className="relative h-6 overflow-hidden rounded bg-amber-500/30">
                {r.intervals.map((i) => (
                    <span
                        key={i.start}
                        className="absolute inset-y-0 bg-primary/60"
                        style={{
                            left: percent(i.start),
                            width: percent(r.startedAt + i.end! - i.start),
                        }}
                    />
                ))}
                {r.markers.map((m) => (
                    <button
                        key={m.id}
                        disabled={!available}
                        title={m.title}
                        className="absolute"
                        style={{ left: percent(m.at) }}
                        onClick={() => seek(m.at)}
                    >
                        ⚑
                    </button>
                ))}
            </div>
            <p className="text-xs text-muted-foreground">Sessão completa · Pausas em âmbar · Lacunas em vermelho</p>
            {r.people.map((p) => (
                <div key={p.id}>
                    <button
                        disabled={!available}
                        aria-pressed={muted.includes(p.id)}
                        onClick={() => mute(muted.includes(p.id) ? muted.filter((x) => x !== p.id) : [...muted, p.id])}
                    >
                        {p.name} {p.role === "owner" ? "· Mestre" : ""}{" "}
                        {available && (muted.includes(p.id) ? "· Voltar a ouvir" : "· Silenciar")}
                    </button>
                    <div className="relative h-4 overflow-hidden rounded bg-muted">
                        {r.segments
                            .filter((s) => s.member === p.id)
                            .map((s) => (
                                <span
                                    key={s.id}
                                    className="absolute inset-y-0 min-w-px"
                                    style={{
                                        left: percent(s.start),
                                        width: percent(r.startedAt + s.end - s.start),
                                        background: s.gap ? "#ef4444" : p.color,
                                    }}
                                />
                            ))}
                        <span className="absolute inset-y-0 w-px bg-foreground" style={{ left: percent(time) }} />
                    </div>
                </div>
            ))}
            <h3>Marcadores</h3>
            {!r.markers.length && <p>Sem marcadores.</p>}
            {r.markers.map((m) => (
                <button key={m.id} disabled={!available} className="block text-left text-primary" onClick={() => seek(m.at)}>
                    {clock(m.at - r.startedAt)} · {m.title}
                </button>
            ))}
        </>
    )
}
