"use client"

import { useEffect, useRef } from "react"
import { Map as MapIcon, Play, Sparkles } from "lucide-react"
import { FAILURE_LABELS, PART_METHOD_LABELS, type MaterialKind } from "../../../../materials/constants"
import { clock, type MaterialPlace } from "../../../../materials/references"
import type { PartDto } from "../../../../materials/types"
import { findMatches } from "../../../../materials/text"
import { plural } from "../materials-ui"
import { Highlighted, useHighlights, useScrollToMark, type TextRange } from "./Highlighted"

const CELL = " | "
/** Pedaços do texto com o lugar em que cada um começa. */
function placed(text: string, separator: string, from = 0) {
    let at = from
    return text.split(separator).map((value) => {
        const start = at
        at += value.length + separator.length
        return { value, start }
    })
}

/** Uma linha por registro; a primeira do bloco é o cabeçalho que o leitor repetiu. */
function SheetTable({ text, row, ranges }: { text: string; row: number | null; ranges: TextRange[] }) {
    return (
        <div className="overflow-x-auto">
            <table className="w-full border-collapse text-sm">
                <tbody>
                    {placed(text, "\n").map((line, i) => (
                        <tr key={i} className="border-b border-white/10 odd:bg-white/[0.02]">
                            <th scope="row" className="w-12 px-2 py-1.5 text-right text-xs font-normal tabular-nums text-white/40">
                                {row === null ? "" : row + i}
                            </th>
                            {placed(line.value, CELL, line.start).map((cell, column) => (
                                <td key={column} className="px-2 py-1.5 align-top text-white/85">
                                    <Highlighted text={cell.value} ranges={ranges} offset={cell.start} />
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
}

/** O que foi lido da parte: o texto da fonte, com o lugar citado em destaque. */
export function PartText({ part, place, term }: { part: PartDto; place: MaterialPlace | null; term: string }) {
    const cited = place?.start !== undefined && place.end !== undefined ? { start: place.start, end: place.end } : null
    const ranges = useHighlights(part.text, cited, term)
    const ref = useScrollToMark<HTMLDivElement>(`${part.materialId}:${part.version}:${part.part}:${cited?.start}:${term}`)
    return (
        <div ref={ref} className="space-y-3 p-4">
            {part.method && part.method !== "native" && (
                <p className="flex items-center gap-1.5 text-xs text-white/50">
                    <Sparkles className="size-3.5" aria-hidden /> {part.aiFrom === null ? PART_METHOD_LABELS[part.method] : "Parte lida por IA"}: confira nomes e números com o original.
                </p>
            )}
            {part.state === "failed" && <p className="text-sm text-amber-200">{part.failure ? FAILURE_LABELS[part.failure] : "Esta parte falhou."}</p>}
            {part.state === "pending" && <p className="text-sm text-white/60">{part.text ? "A IA ainda vai completar esta parte." : "Esta parte ainda não foi lida."}</p>}
            {part.state === "unreadable" && <p className="text-sm text-amber-200">Não deu para ler esta parte. O original continua disponível.</p>}
            {part.cut > 0 && <p className="text-sm text-amber-200">{plural(part.cut, ["caractere passou", "caracteres passaram"])} do limite desta página e não {part.cut === 1 ? "entrou" : "entraram"} no texto. O original continua completo.</p>}
            {part.overlap > 0 && <p className="text-xs text-white/50">Continuação da mesma linha: o começo repete o fim da parte anterior.</p>}
            {part.visual?.description && (
                <p className="rounded-lg border border-white/10 bg-black/20 p-3 text-sm text-white/80">
                    {part.visual.map && <MapIcon className="mr-1.5 inline size-4 text-primary" aria-label="Mapa" />}
                    <Highlighted text={part.visual.description} ranges={cited || !term.trim() ? [] : findMatches(part.visual.description, term)} />
                </p>
            )}
            {part.text ? (
                part.kind === "sheet" ? (
                    <SheetTable text={part.text} row={part.row} ranges={ranges} />
                ) : (
                    (part.aiFrom === null ? [{ title: null, from: 0, to: undefined }] : [{ title: PART_METHOD_LABELS.native, from: 0, to: part.aiFrom }, { title: PART_METHOD_LABELS.ocr, from: part.aiFrom, to: undefined }]).map(({ title, from, to }) => (
                        <div key={from} className="space-y-1">
                            {title && <h4 className="text-xs font-medium text-white/50">{title}</h4>}
                            <div className="whitespace-pre-wrap break-words text-sm leading-relaxed text-white/85">
                                <Highlighted text={part.text.slice(from, to)} ranges={ranges} offset={from} />
                            </div>
                        </div>
                    ))
                )
            ) : (
                part.state === "done" && !part.visual?.description && <p className="text-sm text-white/60">Sem texto nesta parte.</p>
            )}
        </div>
    )
}

/** Falas com o instante; tocar numa leva o áudio até ela. */
export function AudioLines({ part, place, term, onSeek }: { part: PartDto; place: MaterialPlace | null; term: string; onSeek: (at: number) => void }) {
    const ref = useScrollToMark<HTMLOListElement>(`${part.part}:${place?.at}:${term}`)
    const at = place?.at
    if (!part.lines.length) return <PartText part={part} place={place} term={term} />
    return (
        <ol ref={ref} className="space-y-1 p-3">
            {part.lines.map((line, i) => {
                const cited = at !== undefined && at >= line.start && (at < line.end || i === part.lines.length - 1)
                return (
                    <li key={i}>
                        <button
                            type="button"
                            data-cited={cited || undefined}
                            onClick={() => onSeek(line.start)}
                            className="flex w-full items-start gap-3 rounded-lg px-2 py-1.5 text-left text-sm text-white/85 transition-colors hover:bg-white/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary data-[cited]:bg-primary/15"
                        >
                            <span className="inline-flex shrink-0 items-center gap-1 pt-0.5 text-xs tabular-nums text-primary">
                                <Play className="size-3" aria-hidden /> {clock(line.start)}
                            </span>
                            <span className="break-words">
                                <Highlighted text={line.text} ranges={term.trim() ? findMatches(line.text, term) : []} />
                            </span>
                        </button>
                    </li>
                )
            })}
        </ol>
    )
}

/** Um só tocador para o material inteiro: trocar de trecho não recomeça o áudio. */
export function AudioPlayer({ src, seek }: { src: string; seek: { at: number; play: boolean } | null }) {
    const audio = useRef<HTMLAudioElement>(null)
    useEffect(() => {
        const element = audio.current
        if (!element || !seek) return
        const go = () => {
            element.currentTime = seek.at / 1000
            // O navegador pode recusar tocar sem um toque da pessoa; a posição já está certa.
            if (seek.play) void Promise.resolve(element.play()).catch(() => undefined)
        }
        if (element.readyState >= 1) return go()
        element.addEventListener("loadedmetadata", go, { once: true })
        return () => element.removeEventListener("loadedmetadata", go)
    }, [seek])
    return <audio ref={audio} src={src} controls preload="metadata" className="w-full" aria-label="Áudio original" />
}

export const hasOriginalView = (kind: MaterialKind) => kind === "pdf" || kind === "image"
