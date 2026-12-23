import type { MaterialFailure, PartKind, PartNeed } from "../../../materials/constants"
import type { Heading, OutlineItem } from "../../../materials/structure"

/** Unidade de leitura devolvida por um leitor local, na ordem do material. */
export interface ReadUnit {
    kind: PartKind
    label: string
    text: string
    printed?: string
    headings?: Heading[]
    tables?: { title: string; start: number }[]
    /** Primeira linha do bloco, nas planilhas. */
    row?: number
    need?: PartNeed
    /** Caracteres que passaram do teto da página. */
    cut?: number
    /** Caracteres do começo que repetem o fim da parte anterior. */
    overlap?: number
    /** Aba e número da linha de planilha dividida: iguais em todos os pedaços dela. */
    line?: string
}
export interface Opened {
    total: number
    title: string | null
    outline: OutlineItem[]
}

/** Falha com motivo fixo: a mensagem do leitor original nunca sai daqui. */
export class ReaderError extends Error {
    constructor(readonly code: MaterialFailure) {
        super(code)
        this.name = "ReaderError"
    }
}

export type ReaderKind = "pdf" | "docx" | "text" | "web" | "xlsx" | "csv"
export type ReaderTask =
    | { type: "open"; file: string; kind: ReaderKind }
    /** Páginas de `from` a `to` (PDF); nos outros formatos, as unidades já lidas na abertura. */
    | { type: "read"; from: number; to: number }
    /** `area`: só um trecho da página, em frações dela; `side`: maior lado do resultado, em pixels. */
    | { type: "render"; page: number; area?: { x: number; y: number; w: number; h: number }; side?: number }
export interface ReaderResults {
    open: Opened
    read: ReadUnit[]
    render: Uint8Array
}
export type WorkerMessage = { type: "ready" } | { type: "done"; seq: number; result: unknown } | { type: "failed"; seq: number; code: MaterialFailure }
