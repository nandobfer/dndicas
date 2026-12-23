"use client"

import { useCallback, useEffect, useMemo, useState, type ComponentType } from "react"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { parseMentionHref } from "@/features/opex-agent/mentions"
import { cn } from "@/lib/utils"
import { hasHiddenMarker, nodesOf, parseMarkdown } from "../../../journal/blocks"
import { parseJournalLink } from "../../../journal/links"
import type { JournalAttachmentDto, JournalMentionDto } from "../../../journal/types"
import { useJournalMaster } from "../journal-master"
import { EditorSkeleton } from "./EditorSkeleton"
import { IdentifyEntities, type IdentifyTarget } from "./IdentifyEntitiesDialog"
import type { VisualEditorProps } from "./VisualEditor"

const NONE: never[] = []

/** Entradas citadas que já não existiam ao abrir o texto. */
function missingIn(text: string, mentions: readonly JournalMentionDto[]) {
    if (!text.includes("[")) return new Set<string>()
    const known = new Set(mentions.map((mention) => mention.id))
    return new Set(
        nodesOf(parseMarkdown(text)).flatMap((node) => {
            const target = parseJournalLink(node.url)
            return target && "entryId" in target && !known.has(target.entryId) ? [target.entryId] : []
        }),
    )
}

interface Props {
    campaignId: string
    id: string
    label: string
    value: string
    onChange: (value: string) => void
    maxLength: number
    /** Dados das menções que o texto já tinha; sem eles, nenhuma conta como apagada. */
    mentions?: readonly JournalMentionDto[]
    images?: readonly JournalAttachmentDto[]
    /** Miniaturas do catálogo que o texto já citava, por `Tipo:id`. */
    catalogImages?: Record<string, string>
    /** Avisa de uma menção nova; sem ele, o próprio editor guarda os dados dela. */
    onMention?: (mention: JournalMentionDto) => void
    /** Imagens e blocos privados, das entradas do diário; `"images"`, só as imagens, onde não há o que revelar. */
    entryBlocks?: boolean | "images"
    compact?: boolean
    /** Entrada dona do texto, para sugerir relações; `false` esconde o recurso. Só o mestre o vê. */
    identify?: IdentifyTarget | false
    /** Põe o cursor no texto assim que o editor estiver pronto. */
    autoFocus?: boolean
}

type Loaded = ComponentType<VisualEditorProps>

/**
 * Texto do diário com menções e blocos (DND-125). O editor visual vem sob demanda; se ele não carregar ou não puder
 * representar o texto sem perda, o mesmo Markdown continua editável no campo simples.
 */
export function JournalMarkdownEditor({ campaignId, id, label, value, onChange, maxLength, mentions, images = NONE, catalogImages, onMention, entryBlocks = false, compact = false, identify, autoFocus = false }: Props) {
    const canCreate = useJournalMaster() !== null
    const [Visual, setVisual] = useState<Loaded | null>(null)
    const [plain, setPlain] = useState(false)
    const [notice, setNotice] = useState<"load" | "unfit" | null>(null)
    const [learned, setLearned] = useState<readonly JournalMentionDto[]>(NONE)
    const [pictures, setPictures] = useState<Record<string, string>>({})
    const [incoming, setIncoming] = useState<{ text: string } | null>(null)
    /** Tamanho do último texto colado: um longo ganha a oferta de identificar os nomes. */
    const [pasted, setPasted] = useState(0)
    const [missing] = useState(() => (mentions ? missingIn(value, mentions) : new Set<string>()))

    useEffect(() => {
        if (plain || Visual) return
        let alive = true
        import("./VisualEditor").then(
            (loaded) => alive && setVisual(() => loaded.default),
            () => {
                if (!alive) return
                setNotice("load")
                setPlain(true)
            },
        )
        return () => {
            alive = false
        }
    }, [plain, Visual])

    const ready = plain || Visual !== null
    useEffect(() => {
        if (autoFocus && ready) document.getElementById(id)?.focus()
    }, [autoFocus, ready, id])

    const learn = useCallback(
        (mention: JournalMentionDto) => {
            setLearned((current) => (current.some((item) => item.id === mention.id) ? current : [...current, mention]))
            onMention?.(mention)
        },
        [onMention],
    )
    const learnCatalog = useCallback((href: string, image: string) => {
        const entity = parseMentionHref(href)
        if (entity) setPictures((current) => ({ ...current, [`${entity.type}:${entity.id}`]: image }))
    }, [])
    const thumbnails = useMemo(() => ({ ...catalogImages, ...pictures }), [catalogImages, pictures])
    const unfit = useCallback(() => {
        setNotice("unfit")
        setPlain(true)
    }, [])
    const known = learned.length ? [...(mentions ?? NONE), ...learned.filter((item) => !mentions?.some((mention) => mention.id === item.id))] : (mentions ?? NONE)
    const near = value.length > maxLength * 0.9
    return (
        <div className="space-y-1">
            <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
                <Label className="mr-auto" htmlFor={id} onClick={() => document.getElementById(id)?.focus()}>
                    {label}
                </Label>
                {canCreate && identify !== false && (
                    <IdentifyEntities
                        campaignId={campaignId}
                        label={label}
                        text={value}
                        maxLength={maxLength}
                        target={identify}
                        pasted={pasted}
                        onPasteDone={() => setPasted(0)}
                        onMention={learn}
                        onApply={(text) => {
                            onChange(text)
                            setIncoming({ text })
                        }}
                    />
                )}
                <button
                    type="button"
                    className="rounded text-[11px] text-white/60 underline-offset-2 outline-none hover:text-white hover:underline focus-visible:ring-2 focus-visible:ring-primary/60"
                    aria-label={plain ? `${label}: voltar ao editor visual` : `${label}: editar como texto`}
                    onClick={() => {
                        setNotice(null)
                        setPlain(!plain)
                    }}
                >
                    {plain ? "Voltar ao editor visual" : "Editar como texto"}
                </button>
            </div>
            {plain ? (
                <Textarea id={id} rows={compact ? 3 : 10} className="font-mono text-xs" value={value} onChange={(event) => onChange(event.target.value)} onPaste={(event) => setPasted(event.clipboardData.getData("text/plain").length)} />
            ) : Visual ? (
                <Visual campaignId={campaignId} id={id} label={label} value={value} onChange={onChange} mentions={known} missing={missing} images={images} catalogImages={thumbnails} entryBlocks={entryBlocks} compact={compact} canCreate={canCreate} onMention={learn} onCatalogImage={learnCatalog} onUnfit={unfit} incoming={incoming} onPasteText={(text) => setPasted(text.length)} />
            ) : (
                <EditorSkeleton compact={compact} />
            )}
            {notice && (
                <p className="text-xs text-amber-300" role="status">
                    {notice === "load" ? "O editor visual não carregou. O texto continua editável aqui." : "Este texto tem um formato que o editor visual não mostra sem perda. Edite-o aqui como texto."}
                </p>
            )}
            {entryBlocks !== true && hasHiddenMarker(value) && (
                <p className="text-xs text-amber-300" role="alert">
                    Blocos privados e reveláveis só funcionam nas entradas do diário. Tire-os daqui para salvar.
                </p>
            )}
            {near && (
                <p className={cn("text-right text-[11px]", value.length > maxLength ? "text-destructive" : "text-white/50")} role={value.length > maxLength ? "alert" : undefined}>
                    {value.length.toLocaleString("pt-BR")} de {maxLength.toLocaleString("pt-BR")} caracteres, contando os links
                </p>
            )}
        </div>
    )
}
