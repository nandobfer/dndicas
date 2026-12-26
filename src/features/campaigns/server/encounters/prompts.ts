import { z } from "zod"
import { ALTERNATIVE_KINDS, ALTERNATIVE_LABELS, ENCOUNTER_LIMITS as L, RATING_LABELS, SIDE_LABELS, TERRAIN_LABELS, type Rating, type Terrain } from "../../encounters/constants"
import type { Duration } from "../../encounters/duration"
import type { AlternativeInput } from "../../encounters/schema"
import type { Alternative, Unit, Wave } from "../../encounters/types"
import type { PrepContentOf } from "../../session-prep/schema"
import { aiShape } from "../../structure/schema"
import { cut } from "../chapters/context"
import { withoutJournalLinks } from "../journal/markdown"
import type { StageRequest } from "../structure/ai"
import { DATA_ONLY, fenced, join, JSON_ONLY, line } from "../structure/prompts"

/** O pedido das saídas de um encontro (DND-177). Dos personagens vão só a quantidade e o nível. */

/** Quantas sugestões cabem numa resposta. */
const SUGGESTIONS = 6
const TEXT = 1500

export interface DraftInput {
    content: PrepContentOf<"encounter">
    place: string | null
    units: readonly Unit[]
    waves: readonly Wave[]
    levels: readonly (number | null)[]
    terrain: Terrain
    rating: Rating | null
    duration: Pick<Duration, "range" | "atLeast">
    /** O que o mestre escreveu ou mudou: fica como está. */
    kept: readonly Alternative[]
    /** Sugestões anteriores da IA, que esta resposta substitui. */
    previous: readonly Alternative[]
}

const text = (value: string) => cut(line(withoutJournalLinks(value)), TEXT)
const row = (label: string, value: string | null | undefined) => (value && text(value) ? `${label}: ${text(value)}` : null)
const codeOf = (waves: readonly Wave[], id: string | null) => {
    const at = waves.findIndex((wave) => wave.id === id)
    return at < 0 ? null : `R${at + 1}`
}

export const draftInstructions = (own: string) =>
    join(
        own,
        DATA_ONLY,
        `Você ajuda o mestre a preparar saídas para um encontro de RPG de mesa: formas de terminar, encurtar ou mudar a luta se o tempo da sessão ficar curto. Só o mestre lê, e é ele quem decide usar.
${JSON_ONLY} Formato:
{"alternatives":[{"kind":"","title":"","condition":"","how":"","consequences":"","minutes":10,"wave":null}]}
- kind: ${ALTERNATIVE_KINDS.map((kind) => `${kind} (${ALTERNATIVE_LABELS[kind]})`).join(", ")}.
- title: nome curto, de até ${L.name} caracteres.
- condition: o sinal na mesa que mostra que é hora de oferecer esta saída.
- how: como conduzir, em uma a três frases, com o que as criaturas fazem ou dizem.
- consequences: o que muda na história depois. Usar uma saída também tem preço ou ganho.
- minutes: minutos para conduzir a saída, inteiro de 1 a ${L.minutes}; null se não der para dizer.
- wave: só em reinforcement, o código de um reforço de <reforcos>; null nos outros. Sem reforços na lista, não use reinforcement.
De 3 a ${SUGGESTIONS} saídas, de tipos diferentes sempre que fizer sentido. Cada texto tem até ${L.text} caracteres.
Use só as criaturas, os lugares e os objetivos informados: não crie fichas, reforços nem estatísticas. Respeite as táticas, a fuga e a rendição que o mestre já escreveu.
Nunca sugira mudar em segredo pontos de vida, dados, iniciativa ou dificuldade, nem decida pelos jogadores: a saída acontece na história, à vista de todos.`,
    )

export function draftPrompt({ content, place, units, waves, levels, terrain, rating, duration, kept, previous }: DraftInput): string {
    const creatures = units.filter((unit) => !unit.out).map((unit) => [line(unit.name), SIDE_LABELS[unit.side], unit.cr && `ND ${unit.cr}`, unit.waveId && `entra no reforço ${codeOf(waves, unit.waveId) ?? "sem código"}`].filter(Boolean).join(" | "))
    const written = (rows: readonly Alternative[]) => rows.map((entry) => `${ALTERNATIVE_LABELS[entry.kind]} | ${line(entry.title)}${entry.how ? ` | ${text(entry.how)}` : ""}`).join("\n")
    const { range, atLeast } = duration
    return join(
        fenced(
            "encontro",
            [
                row("Título", content.title),
                row("Cena", place),
                row("Objetivo", content.objective),
                row("Terreno", content.terrain),
                row("Estratégias", content.strategies),
                row("Fuga", content.escape),
                row("Rendição", content.surrender),
                row("Efeitos", content.effects),
                ...content.participants.map((entry) => (entry.role ? row(`Papel de ${line(entry.name)}`, entry.role) : null)),
            ]
                .filter(Boolean)
                .join("\n"),
        ),
        fenced("criaturas", creatures.join("\n")),
        fenced("reforcos", waves.map((wave) => [codeOf(waves, wave.id), line(wave.name), row("quando", wave.trigger), wave.appliedAt && "já entrou"].filter(Boolean).join(" | ")).join("\n")),
        [
            levels.length ? `Personagens: ${levels.length}, de nível ${levels.map((level) => level ?? "desconhecido").join(", ")}.` : "Personagens: grupo ainda não informado.",
            `Terreno: ${TERRAIN_LABELS[terrain]}.`,
            rating && `Dificuldade estimada: ${RATING_LABELS[rating]}.`,
            range && `Duração estimada: ${atLeast ? `pelo menos ${range.min}` : `entre ${range.min} e ${range.max}`} minutos.`,
        ]
            .filter(Boolean)
            .join("\n"),
        fenced("saidas_do_mestre", written(kept)),
        kept.length > 0 && "As de <saidas_do_mestre> continuam como estão: não as repita.",
        fenced("sugestoes_anteriores", written(previous)),
        previous.length > 0 && "As de <sugestoes_anteriores> serão trocadas pela sua resposta: traga ideias diferentes delas.",
    )
}

const { word, name } = aiShape
const optional = word(L.text)
    .nullish()
    .transform((value) => value ?? "")
const suggestion = z.object({
    kind: z.enum(ALTERNATIVE_KINDS),
    title: name(L.name),
    condition: optional,
    how: optional,
    consequences: optional,
    minutes: z.number().transform(Math.round).pipe(z.number().min(1).max(L.minutes)).nullish().catch(null),
    wave: z.string().nullish().catch(null),
})
/** Uma saída malformada sai sozinha; sem nenhuma que sirva, a resposta não vale. */
export const draftOutput = z.object({
    alternatives: z
        .array(suggestion.nullable().catch(null))
        .transform((rows) => rows.flatMap((entry) => entry ?? []).slice(0, SUGGESTIONS))
        .refine((rows) => rows.length > 0),
})
export type DraftOutput = z.infer<typeof draftOutput>

export const draftRequest = (own: string, input: DraftInput): StageRequest => ({ instructions: draftInstructions(own), prompt: draftPrompt(input) })
/** O reforço que a IA citou e não existe fica em branco, com a lacuna à vista na própria saída. */
export const suggestionsOf = ({ alternatives }: DraftOutput, waves: readonly Pick<Wave, "id">[], newId: () => string): AlternativeInput[] =>
    alternatives.map(({ wave, minutes, ...entry }) => ({ ...entry, id: newId(), minutes: minutes ?? null, waveId: entry.kind === "reinforcement" ? (waves.find((_, i) => `R${i + 1}` === wave?.trim())?.id ?? null) : null }))
