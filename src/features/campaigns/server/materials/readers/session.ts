import { readDocx, readText, readWeb } from "./documents"
import { PdfReader } from "./pdf"
import { readCsv, readXlsx } from "./sheets"
import { ReaderError, type Opened, type ReaderResults, type ReaderTask, type ReadUnit } from "./types"

/** Um arquivo aberto e as tarefas sobre ele. Roda dentro do worker; nos testes, no próprio processo. */
export function createSession() {
    let pdf: PdfReader | null = null
    let units: ReadUnit[] = []

    async function open({ file, kind }: Extract<ReaderTask, { type: "open" }>): Promise<Opened> {
        if (kind === "pdf") {
            const { reader, opened } = await PdfReader.open(file)
            pdf = reader
            return opened
        }
        const read = { docx: readDocx, text: readText, web: readWeb, xlsx: readXlsx, csv: readCsv }[kind]
        const result = await read(file)
        units = result.units
        return { total: units.length, title: result.title, outline: [] }
    }

    async function run<T extends ReaderTask>(task: T): Promise<ReaderResults[T["type"]]>
    async function run(task: ReaderTask): Promise<ReaderResults[ReaderTask["type"]]> {
        if (task.type === "open") return open(task)
        if (task.type === "read") return pdf ? pdf.read(task.from, task.to) : units.slice(task.from - 1, task.to)
        if (!pdf) throw new ReaderError("internal")
        return pdf.render(task.page, task.area, task.side)
    }
    return { run, close: async () => void (await pdf?.close()) }
}
export type ReaderSession = ReturnType<typeof createSession>
