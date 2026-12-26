"use client"

import { Loader2, RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { MISSING_FILES } from "../../adventures/constants"
import { missingText } from "../../adventures/labels"
import type { MissingFileDto } from "../../adventures/types"
import type { useCopyFiles } from "../../hooks/useAdventures"
import { CheckboxField } from "../CheckboxField"
import { PlainRow, RefList } from "./copy-ui"

export function MissingList({ title, files }: { title: string; files: readonly MissingFileDto[] }) {
    return (
        <RefList title={title}>
            {files.map((file, i) => (
                <PlainRow key={i} label={missingText(file)} note={MISSING_FILES[file.kind].effect} />
            ))}
        </RefList>
    )
}

/** Conferência dos arquivos antes de copiar (DND-179). Sem resposta do armazenamento, avisa e não prende o mestre. */
export function FilesCheck({ query, accepted, onAccept }: { query: ReturnType<typeof useCopyFiles>; accepted: boolean; onAccept: (accepted: boolean) => void }) {
    const { data, isError, isFetching, refetch } = query
    if (!data && !isError)
        return (
            <p role="status" className="flex items-center gap-2 text-xs text-white/60">
                <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden /> Conferindo se todos os arquivos ainda existem
            </p>
        )
    return (
        <>
            {(isError || data?.unknown) && (
                <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-sm text-white/80">
                    <p role="status" className="min-w-0 flex-1 basis-56">
                        O armazenamento não respondeu, e não deu para conferir todos os arquivos. Você pode continuar: se algum faltar, a cópia para e pergunta.
                    </p>
                    <Button type="button" size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
                        <RotateCcw className={isFetching ? "animate-spin motion-reduce:animate-none" : undefined} aria-hidden /> Conferir de novo
                    </Button>
                </div>
            )}
            {!!data?.missing.length && (
                <div className="space-y-2">
                    <MissingList title="Arquivos que não existem mais" files={data.missing} />
                    <CheckboxField className="text-white" checked={accepted} onChange={onAccept}>
                        Continuar sem estes arquivos
                    </CheckboxField>
                </div>
            )}
        </>
    )
}
