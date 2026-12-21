import { memo, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/opex/button"
import { Checkbox } from "@/core/ui/checkbox"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { Textarea } from "@/core/ui/textarea"
import { clock } from "../../recordings/types"
import { NARRATION_LABEL, UNKNOWN_CHARACTER_LABEL, normalizeSearch, uncertainLabels, type CharacterRef, type TranscriptLine as Line } from "../../recordings/transcript-types"

/** Destaca as ocorrências da busca sem distinção de acento e caixa. */
export function highlight(text: string, term: string): ReactNode {
    const needle = normalizeSearch(term.trim())
    if (needle.length < 2) return text
    // Posição de cada caractere normalizado no texto original.
    let flat = ""
    const origin: number[] = []
    for (let i = 0; i < text.length; i++) {
        const n = normalizeSearch(text[i]!)
        flat += n
        for (let k = 0; k < n.length; k++) origin.push(i)
    }
    const out: ReactNode[] = []
    let cursor = 0,
        from = flat.indexOf(needle)
    while (from >= 0) {
        const start = origin[from]!,
            end = origin[from + needle.length - 1]! + 1
        if (start > cursor) out.push(text.slice(cursor, start))
        out.push(
            <mark key={start} className="rounded bg-primary/30 text-inherit">
                {text.slice(start, end)}
            </mark>,
        )
        cursor = end
        from = flat.indexOf(needle, from + needle.length)
    }
    if (cursor < text.length) out.push(text.slice(cursor))
    return out
}

export function characterBadge(line: Line, owner: boolean) {
    if (line.character) return line.character.kind === "narration" ? NARRATION_LABEL : `como ${line.character.label}`
    if (owner && line.suggestion && line.suggestion.kind !== "unknown") return `Sugestão: ${line.suggestion.label} · incerta`
    return UNKNOWN_CHARACTER_LABEL
}

const refKey = (c: CharacterRef | { kind: string; id?: string } | null) => (c ? `${c.kind}:${c.id ?? ""}` : "none")
type Person = { id: string; name: string; color: string }
export type LineSave = { text?: string; speaker?: string; character?: { kind: "narration" } | { kind: "character" | "npc"; id: string } | null }
export function parseRef(value: string): LineSave["character"] {
    if (value === "none") return null
    const [kind, id] = value.split(":")
    return kind === "narration" ? { kind: "narration" } : { kind: kind as "character" | "npc", id: id! }
}

function Editor({
    line,
    people,
    candidates,
    pending,
    onSave,
    onCancel,
}: {
    line: Line
    people: Person[]
    candidates: CharacterRef[]
    pending: boolean
    onSave: (patch: LineSave, revision: number) => void
    onCancel: () => void
}) {
    // Retrato da fala na abertura do editor: uma atualização em tempo real (outra aba) não muda a base da comparação
    // nem a revisão enviada, então só vai o que foi alterado aqui, e a revisão antiga recebe o conflito do servidor.
    const [initial] = useState(() => ({ text: line.text, speaker: line.member, character: refKey(line.character), revision: line.revision ?? 0 }))
    const [text, setText] = useState(initial.text),
        [speaker, setSpeaker] = useState(initial.speaker),
        [character, setCharacter] = useState(initial.character)
    return (
        <form
            className="mt-2 space-y-2"
            onSubmit={(e) => {
                e.preventDefault()
                const patch: LineSave = {}
                if (text.trim() !== initial.text) patch.text = text.trim()
                if (speaker !== initial.speaker) patch.speaker = speaker
                if (character !== initial.character) patch.character = parseRef(character)
                onSave(patch, initial.revision)
            }}
        >
            <Textarea aria-label="Texto da fala" value={text} onChange={(e) => setText(e.target.value)} />
            <div className="grid gap-2 sm:grid-cols-2">
                <Select value={speaker} onValueChange={setSpeaker}>
                    <SelectTrigger aria-label="Falante">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {people.map((p) => (
                            <SelectItem key={p.id} value={p.id}>
                                {p.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Select value={character} onValueChange={setCharacter}>
                    <SelectTrigger aria-label="Personagem">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value="none">{UNKNOWN_CHARACTER_LABEL}</SelectItem>
                        {candidates.map((c) => (
                            <SelectItem key={refKey(c)} value={refKey(c)}>
                                {c.label}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
            {line.machineText !== undefined && line.machineText !== text && <p className="text-xs text-muted-foreground">Original da transcrição: {line.machineText || "(vazio)"}</p>}
            <div className="flex gap-2">
                <Button type="submit" disabled={pending}>
                    Salvar correção
                </Button>
                <Button type="button" variant="ghost" onClick={onCancel}>
                    Cancelar
                </Button>
            </div>
        </form>
    )
}

export type LineProps = {
    line: Line
    person: Person | undefined
    owner: boolean
    available: boolean
    active: boolean
    focused: boolean
    term: string
    selected: boolean
    solo: boolean
    startedAt: number
    people: Person[]
    candidates: CharacterRef[]
    pending: boolean
    onPlay: (line: Line, solo: boolean) => void
    onSelect: (line: Line, on: boolean) => void
    onSave: (line: Line, patch: LineSave, revision: number, done: () => void) => void
    onHistory: (line: Line) => void
}

export const TranscriptLine = memo(function TranscriptLine(p: LineProps) {
    const { line } = p
    const [editing, edit] = useState(false)
    const badge = characterBadge(line, p.owner)
    const uncertainSuggestion = !line.character && p.owner && line.suggestion && line.suggestion.kind !== "unknown"
    return (
        <article
            id={"line-" + line.id}
            data-line={line.id}
            aria-current={p.active ? "true" : undefined}
            className={`rounded-lg border p-3 text-sm ${p.active ? "border-primary bg-primary/10" : "border-white/10"} ${p.focused ? "ring-1 ring-primary" : ""}`}
        >
            <header className="flex flex-wrap items-center gap-2">
                {p.owner && <Checkbox aria-label="Selecionar fala" checked={p.selected} onCheckedChange={(v) => p.onSelect(line, v === true)} />}
                <span className="tabular-nums text-muted-foreground" title={new Date(line.at).toLocaleTimeString("pt-BR")}>
                    {clock(line.at - p.startedAt)}
                </span>
                <span className="flex items-center gap-1 font-semibold">
                    <span aria-hidden className="h-2 w-2 rounded-full" style={{ background: p.person?.color ?? "#888" }} />
                    {p.person?.name ?? "Participante"}
                </span>
                <span className={`rounded-full px-2 text-xs ${uncertainSuggestion ? "border border-dashed border-amber-400 text-amber-300" : "bg-white/10"}`}>{badge}</span>
                {line.uncertain.map((u) => (
                    <span key={u} title={uncertainLabels[u]} className="rounded-full border border-amber-400/60 px-2 text-xs text-amber-300">
                        incerta · {uncertainLabels[u]}
                    </span>
                ))}
                {line.edited && <span className="text-xs text-muted-foreground">corrigida</span>}
                <span className="ml-auto flex gap-1">
                    <Button
                        variant="ghost"
                        size="sm"
                        disabled={!p.available}
                        title={p.available ? "Ouvir trecho" : "Mídia indisponível"}
                        aria-label="Ouvir trecho"
                        onClick={() => p.onPlay(line, p.solo)}
                    >
                        ▶
                    </Button>
                    {p.owner && !editing && (
                        <>
                            <Button variant="ghost" size="sm" onClick={() => edit(true)}>
                                Corrigir
                            </Button>
                            <Button variant="ghost" size="sm" onClick={() => p.onHistory(line)}>
                                Histórico
                            </Button>
                        </>
                    )}
                </span>
            </header>
            {editing ? (
                <Editor
                    line={line}
                    people={p.people}
                    candidates={p.candidates}
                    pending={p.pending}
                    onCancel={() => edit(false)}
                    onSave={(patch, revision) => (Object.keys(patch).length ? p.onSave(line, patch, revision, () => edit(false)) : edit(false))}
                />
            ) : (
                <p className="mt-1 whitespace-pre-wrap">{line.text ? highlight(line.text, p.term) : <em className="text-muted-foreground">[inaudível]</em>}</p>
            )}
        </article>
    )
})
