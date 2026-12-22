"use client"

import { AlertTriangle, CheckCircle2, Copy, Loader2, RotateCcw, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { formatAttachmentSize } from "@/lib/attachments"
import { isPending, type MaterialUploads, type UploadItem } from "../../../hooks/useMaterialUploads"
import { plural, ProgressBar } from "./materials-ui"

const SHOWN = 60
const FILES = ["arquivo", "arquivos"] as const

/** O lote inteiro, um por linha: quem falhou mostra o motivo e não segura os outros. */
export function MaterialUploadList({ uploads }: { uploads: MaterialUploads }) {
    const { items } = uploads
    if (!items.length) return null
    const waiting = items.filter(isPending).length
    const failed = items.filter(({ status }) => status === "error" || status === "refused").length
    // O que pede atenção primeiro, depois o que está andando.
    const order = ({ status }: UploadItem) => (status === "error" || status === "refused" ? 0 : status === "uploading" || status === "confirming" ? 1 : status === "queued" ? 2 : 3)
    const shown = [...items].sort((a, b) => order(a) - order(b)).slice(0, SHOWN)
    return (
        <section aria-label="Envios" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex flex-wrap items-center gap-2">
                <p className="mr-auto text-sm font-medium text-white" role="status">
                    {waiting ? `Enviando ${plural(items.length - waiting, FILES)} de ${items.length}` : `${plural(items.length - failed, ["arquivo enviado", "arquivos enviados"])}`}
                    {failed > 0 && <span className="text-amber-300"> · {failed} com problema</span>}
                </p>
                {items.some((item) => !isPending(item)) && (
                    <Button size="sm" variant="ghost" onClick={uploads.clear}>
                        Limpar concluídos
                    </Button>
                )}
            </div>
            <ul className="max-h-64 space-y-1.5 overflow-y-auto">
                {shown.map((item) => (
                    <Row key={item.id} item={item} uploads={uploads} />
                ))}
            </ul>
            {items.length > SHOWN && <p className="text-xs text-white/50">E mais {plural(items.length - SHOWN, FILES)}.</p>}
        </section>
    )
}

const TEXT = { queued: "Na fila", uploading: "Enviando", confirming: "Conferindo", done: "Enviado", duplicate: "Já estava nos materiais", error: "Falhou", refused: "Não pode ser enviado" }

function Row({ item, uploads }: { item: UploadItem; uploads: MaterialUploads }) {
    const { status, note } = item
    const problem = status === "error" || status === "refused"
    const Icon = problem ? AlertTriangle : status === "duplicate" ? Copy : status === "done" ? CheckCircle2 : Loader2
    return (
        <li className="flex items-center gap-3 rounded-lg bg-black/20 px-3 py-2 text-sm">
            <Icon className={`size-4 shrink-0 ${problem ? "text-amber-300" : status === "done" ? "text-emerald-400" : "text-white/60"} ${status === "uploading" || status === "confirming" ? "animate-spin motion-reduce:animate-none" : ""}`} aria-hidden />
            <div className="min-w-0 flex-1 space-y-1">
                <p className="truncate text-white" title={item.folder ? `${item.folder}/${item.name}` : item.name}>
                    {item.name}
                </p>
                <p className={`text-xs ${problem ? "text-amber-200" : "text-white/60"}`}>
                    {problem ? note : status === "duplicate" ? `Mesmo conteúdo de “${note}”` : `${TEXT[status]} · ${formatAttachmentSize(item.size)}`}
                </p>
                {status === "uploading" && <ProgressBar value={item.progress} label={`Envio de ${item.name}`} />}
            </div>
            {status === "error" && (
                <Button size="sm" variant="outline" onClick={() => uploads.retry(item.id)} aria-label={`Tentar enviar ${item.name} de novo`}>
                    <RotateCcw aria-hidden /> Tentar de novo
                </Button>
            )}
            <Button size="sm" variant="ghost" onClick={() => uploads.remove(item.id)} aria-label={isPending(item) ? `Cancelar o envio de ${item.name}` : `Tirar ${item.name} da lista`}>
                <X aria-hidden />
            </Button>
        </li>
    )
}
