"use client"

import * as React from "react"
import { useMemo } from "react"
import { cn } from "@/core/utils"
import { entityColors } from "@/lib/config/colors"
import { useIsMobile } from "@/core/hooks/useMediaQuery"
import { EntityPreviewTooltip } from "./entity-preview-tooltip"
import { SimpleGlassTooltip } from "@/components/ui/glass-tooltip"
import { GlassDiceValue } from "@/components/ui/glass-dice-value"
import type { DiceType } from "@/features/spells/types/spells.types"
import {
    diceFuse,
    DICE_UNIFIED_REGEX,
    DICE_LOOKAHEAD_REGEX,
    decodeHTMLEntities,
} from "../utils/dice-render-utils"
export { EntityTitleLink } from "./entity-title-link"

function parseCssStyleString(cssStr: string): React.CSSProperties {
    const style: Record<string, string> = {}
    cssStr.split(";").forEach((rule) => {
        const colonIndex = rule.indexOf(":")
        if (colonIndex === -1) return
        const property = rule.substring(0, colonIndex).trim()
        const value = rule.substring(colonIndex + 1).trim()
        if (!property || !value) return
        const camelProp = property.replace(/-([a-z])/g, (_, char: string) => char.toUpperCase())
        style[camelProp] = value
    })
    return style as React.CSSProperties
}

interface MentionBadgeProps {
    id: string
    label: string
    type?: string
    className?: string
    delayDuration?: number
    /** Fora da ordem do Tab dentro dos editores, onde a menção é parte do texto. */
    focusable?: boolean
    icon?: React.ReactNode
    imageUrl?: string | null
}

export function MentionContent({
    html,
    delayDuration = 200,
    mode = "inline",
    imageWidth = "300px",
    className,
}: {
    html: string
    delayDuration?: number
    mode?: "inline" | "block"
    imageWidth?: string | "small"
    className?: string
}) {
    const isMobile = useIsMobile()
    const [isMounted, setIsMounted] = React.useState(false)

    React.useEffect(() => {
        setIsMounted(true)
    }, [])

    const contents = useMemo(() => {
        if (!html) return null

        // SSR Fallback or if document is not available
        if (!isMounted || typeof document === "undefined") {
            return <span dangerouslySetInnerHTML={{ __html: html }} />
        }

        const parser = new DOMParser()
        const doc = parser.parseFromString(html, "text/html")
        const body = doc.body

        const convertNode = (node: Node, index: number): React.ReactNode => {
            if (node.nodeType === Node.TEXT_NODE) {
                const text = node.textContent || ""

                const elements: React.ReactNode[] = []
                let lastIndex = 0

                // Color damage type word immediately following a dice-value element span
                const prevEl = node.previousSibling
                if (
                    prevEl?.nodeType === Node.ELEMENT_NODE &&
                    (prevEl as HTMLElement).getAttribute("data-type") === "dice-value"
                ) {
                    const wordMatch = /^(\s*)([a-záàâãéèêíïóôõöúçñ]{4,})/i.exec(text)
                    if (wordMatch) {
                        const fuseResult = diceFuse.search(wordMatch[2])
                        if (fuseResult.length > 0) {
                            const item = fuseResult[0].item
                            if (wordMatch[1]) elements.push(wordMatch[1])
                            elements.push(
                                <span key={`dmg-after-dice-${index}`} className="font-medium" style={{ color: item.hex }}>
                                    {wordMatch[2]}
                                </span>,
                            )
                            lastIndex = wordMatch[0].length
                        }
                    }
                }

                // Unified regex (reused from dice-render-utils; must reset lastIndex each call)
                const unifiedRegex = new RegExp(DICE_UNIFIED_REGEX.source, DICE_UNIFIED_REGEX.flags)
                unifiedRegex.lastIndex = lastIndex

                let match
                while ((match = unifiedRegex.exec(text)) !== null) {
                    const matchIndex = match.index

                    if (matchIndex > lastIndex) {
                        elements.push(text.substring(lastIndex, matchIndex))
                    }

                    const [fullMatch, qty, faces, bracketType, bonus, naturalType] = match

                    // Se for um dado (match no grupo 1/2)
                    if (qty && faces) {
                        const quantidade = parseInt(qty, 10)
                        const tipo = `d${faces}` as DiceType
                        const bonusValue = bonus ? parseInt(bonus, 10) : undefined

                        // Se houver tipo em colchetes, usamos Fuse para encontrar a cor e ESCONDEMOS o colchete
                        if (bracketType) {
                            const fuseResult = diceFuse.search(bracketType)
                            const item = fuseResult.length > 0 ? fuseResult[0].item : null

                            elements.push(
                                <GlassDiceValue
                                    key={`dice-bracket-${index}-${matchIndex}`}
                                    value={{ quantidade, tipo }}
                                    bonus={bonusValue}
                                    colorOverride={item ? { text: `text-[${item.hex}]`, bgAlpha: item.color.bgAlpha } : undefined}
                                    className="mx-0.5"
                                />,
                            )
                        } else {
                            // Espiar o texto seguinte por contexto de dano natural
                            const remainingText = text.substring(unifiedRegex.lastIndex)
                            const nextNaturalMatch = DICE_LOOKAHEAD_REGEX.exec(remainingText)

                            let colorOverride = undefined
                            if (nextNaturalMatch) {
                                const nextType = nextNaturalMatch[1]
                                const fuseResult = diceFuse.search(nextType)
                                if (fuseResult.length > 0) {
                                    const item = fuseResult[0].item
                                    colorOverride = { text: `text-[${item.hex}]`, bgAlpha: item.color.bgAlpha }
                                }
                            }

                            elements.push(<GlassDiceValue key={`dice-simple-${index}-${matchIndex}`} value={{ quantidade, tipo }} bonus={bonusValue} colorOverride={colorOverride} className="mx-0.5" />)
                        }
                    }
                    // Se for um texto de dano natural (match no grupo 5)
                    else if (naturalType) {
                        const fuseResult = diceFuse.search(naturalType)
                        const item = fuseResult.length > 0 ? fuseResult[0].item : null

                        if (item) {
                            elements.push(
                                <span key={`natural-dmg-${index}-${matchIndex}`} className="font-medium transition-colors" style={{ color: item.hex }}>
                                    {fullMatch}
                                </span>,
                            )
                        } else {
                            elements.push(fullMatch)
                        }
                    }

                    lastIndex = unifiedRegex.lastIndex
                }

                if (lastIndex < text.length) {
                    elements.push(text.substring(lastIndex))
                }

                if (elements.length === 0) return text
                return <React.Fragment key={`text-parts-${index}`}>{elements}</React.Fragment>
            }

            if (node.nodeType === Node.ELEMENT_NODE) {
                const el = node as HTMLElement
                const tagName = el.tagName.toLowerCase()

                // Special handling for DiceValue nodes (saved by RichTextEditor)
                if (tagName === "span" && el.getAttribute("data-type") === "dice-value") {
                    const qty = parseInt(el.getAttribute("data-qty") || "1", 10)
                    const faces = parseInt(el.getAttribute("data-faces") || "6", 10)
                    const colorHex = el.getAttribute("data-color-hex") || undefined
                    const bonusAttr = el.getAttribute("data-bonus")
                    const bonus = bonusAttr ? parseInt(bonusAttr, 10) : undefined
                    const tipo = `d${faces}` as DiceType
                    return (
                        <GlassDiceValue
                            key={`dice-node-${index}`}
                            value={{ quantidade: qty, tipo }}
                            bonus={bonus}
                            colorOverride={colorHex ? { text: colorHex } : undefined}
                            className="mx-0.5"
                        />
                    )
                }

                // Special handling for Mentions
                if (tagName === "span" && el.getAttribute("data-type") === "mention") {
                    const id = el.getAttribute("data-id") || ""
                    const label = el.getAttribute("data-label") || el.textContent || ""
                    const type = el.getAttribute("data-entity-type") || "Regra"
                    return <MentionBadge key={`mention-${index}`} id={id} label={label} type={type} delayDuration={delayDuration} />
                }

                // Special handling for Images
                if (tagName === "img") {
                    const src = el.getAttribute("src") || ""
                    if (src) {
                        const isSmall = imageWidth === "small"

                        if (isSmall) {
                            return (
                                <SimpleGlassTooltip
                                    key={`img-${index}`}
                                    delayDuration={100}
                                    className="!p-1"
                                    content={<img src={src} className="max-w-[500px] max-h-[500px] rounded-lg shadow-2xl border border-white/10 block" alt="Preview" />}
                                >
                                    <img
                                        src={src}
                                        className="h-8 w-auto inline-block align-middle rounded-[2px] border border-white/20 mx-0.5 hover:scale-110 transition-transform cursor-zoom-in"
                                        alt="Thumb"
                                    />
                                </SimpleGlassTooltip>
                            )
                        }

                        return (
                            <img
                                key={`img-${index}`}
                                src={src}
                                style={{ width: isMobile ? "100%" : imageWidth, height: "auto" }}
                                className="rounded-lg border border-white/20 max-w-full block my-2"
                                alt="Content Image"
                            />
                        )
                    }
                }

                // Special handling for Tables — styled like ChargesPreview
                if (tagName === "table") {
                    const children = Array.from(node.childNodes).map((child, i) => convertNode(child, i))
                    return (
                        <div key={`table-wrapper-${index}`} className="rounded-xl overflow-hidden border border-white/10 bg-white/[0.02] my-3">
                            <div className="overflow-x-auto">
                                <table className="w-full border-collapse">{children}</table>
                            </div>
                        </div>
                    )
                }

                if (tagName === "thead") {
                    const children = Array.from(node.childNodes).map((child, i) => convertNode(child, i))
                    return <thead key={`thead-${index}`} className="border-b border-white/5 bg-white/[0.03]">{children}</thead>
                }

                if (tagName === "tbody") {
                    const children = Array.from(node.childNodes).map((child, i) => convertNode(child, i))
                    return <tbody key={`tbody-${index}`}>{children}</tbody>
                }

                if (tagName === "tr") {
                    const children = Array.from(node.childNodes).map((child, i) => convertNode(child, i))
                    return <tr key={`tr-${index}`} className="border-b border-white/5 last:border-b-0">{children}</tr>
                }

                if (tagName === "th") {
                    const children = Array.from(node.childNodes).map((child, i) => convertNode(child, i))
                    return <th key={`th-${index}`} className="px-3 py-2 text-left text-[9px] font-black uppercase tracking-[0.15em] text-white/30">{children}</th>
                }

                if (tagName === "td") {
                    const children = Array.from(node.childNodes).map((child, i) => convertNode(child, i))
                    return <td key={`td-${index}`} className="px-3 py-2 text-xs text-white/70">{children}</td>
                }

                // If inline mode, flatten structural blocks to avoid breaks
                const blockTags = ["p", "div", "ul", "ol", "li", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre"]
                if (mode === "inline" && blockTags.includes(tagName)) {
                    return <React.Fragment key={`flat-${index}`}>{Array.from(node.childNodes).map((child, i) => convertNode(child, i))} </React.Fragment>
                }

                // Default: Recreate the element while recursing for special nodes
                const children = Array.from(node.childNodes).map((child, i) => convertNode(child, i))
                const props: any = { key: `${tagName}-${index}` }

                Array.from(el.attributes).forEach((attr) => {
                    const name = attr.name === "class" ? "className" : attr.name
                    if (name === "style") {
                        props.style = parseCssStyleString(attr.value)
                    } else {
                        props[name] = attr.value
                    }
                })

                return React.createElement(tagName, props, children.length > 0 ? children : undefined)
            }
            return null
        }

        return Array.from(body.childNodes).map((node, i) => convertNode(node, i))
    }, [html, delayDuration, mode, isMounted, isMobile, imageWidth])

    if (mode === "block") {
        return (
            <div
                className={cn(
                    "prose prose-invert prose-xs max-w-none",
                    "prose-p:my-0 [&_p+p]:mt-2 prose-headings:mb-4 prose-headings:mt-6",
                    "prose-ul:list-disc prose-ol:list-decimal prose-li:my-0.5",
                    "[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5",
                    "[&_li]:marker:text-white/30",
                    "[&_p]:min-h-[1em]",
                    className,
                )}
            >
                {contents}
            </div>
        )
    }

    return <span className={cn("inline align-middle", className)}>{contents}</span>
}

const PLAIN_LABEL = /<[^>]+>/g

interface MentionChipProps extends Omit<React.HTMLAttributes<HTMLSpanElement>, "children"> {
    label: string
    type: string
    /** Classe de cor; por padrão, a do tipo no catálogo. */
    tone?: string
    icon?: React.ReactNode
    imageUrl?: string | null
    /** Alvo apagado ou que o leitor não vê mais. */
    muted?: boolean
    /** Alvo que segue existindo, mas saiu de cena (morto, missão encerrada). */
    faded?: boolean
    delayDuration?: number
}

/** Aparência do badge, sem comportamento: o gatilho dos tooltips do catálogo e da campanha. */
export const MentionChip = React.forwardRef<HTMLSpanElement, MentionChipProps>(function MentionChip({ label, type, tone, icon, imageUrl, muted = false, faded = false, delayDuration = 400, className, ...props }, ref) {
    const key = (type in entityColors ? type : "Regra") as keyof typeof entityColors
    return (
        <span
            ref={ref}
            {...props}
            className={cn(
                "mention inline-flex max-w-full items-center gap-1.5 px-1.5 py-0.5 rounded-md font-bold text-[12px] border transition-all cursor-help outline-none focus-visible:ring-2 focus-visible:ring-primary/60 motion-reduce:transition-none",
                tone ?? entityColors[key].mention,
                faded && "opacity-70 saturate-50",
                muted && "cursor-default border-dashed border-white/20 bg-white/5 text-white/50 line-through decoration-white/30",
                className,
            )}
        >
            {imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={imageUrl} alt="" loading="lazy" draggable={false} className="size-4 shrink-0 rounded-full object-cover" />
            ) : (
                icon
            )}
            <span className="opacity-40 text-[9px] uppercase font-bold tracking-tight border-r border-current/20 pr-1 shrink-0">{type}</span>
            <span className={icon || imageUrl ? "min-w-0 truncate" : "whitespace-nowrap"}>
                <MentionContent html={label} delayDuration={delayDuration} />
            </span>
        </span>
    )
})

export function MentionBadge({ id, label, type = "Regra", className, delayDuration = 400, focusable = true, icon, imageUrl }: MentionBadgeProps) {
    return (
        <span className={cn("inline-flex relative group/mention mx-0.5 align-middle", className)}>
            <EntityPreviewTooltip entityId={id} entityType={type} delayDuration={delayDuration} label={label.replace(PLAIN_LABEL, "")}>
                <MentionChip label={label} type={type} icon={icon} imageUrl={imageUrl} delayDuration={delayDuration} role="button" tabIndex={focusable ? 0 : -1} />
            </EntityPreviewTooltip>
        </span>
    )
}
