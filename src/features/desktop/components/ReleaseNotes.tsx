import ReactMarkdown from "react-markdown"

/** Novidades de uma versão. Só texto e listas: sem HTML, links ou imagens. */
export function ReleaseNotes({ text }: { text: string }) {
    return (
        <div className="space-y-2 text-sm text-white/70 [&_li]:ml-4 [&_li]:list-disc [&_ul]:space-y-1">
            <ReactMarkdown allowedElements={["p", "ul", "ol", "li", "strong", "em", "code"]} unwrapDisallowed>
                {text}
            </ReactMarkdown>
        </div>
    )
}
