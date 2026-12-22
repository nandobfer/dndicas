import { crc32, deflateRawSync } from "node:zlib"

/** Arquivos de amostra gerados na hora: nenhum livro de verdade entra no repositório. */

/** `text`: linhas `[tamanho da fonte, texto]`. `image`: cor da figura que cobre a página inteira. */
export interface PdfPage {
    text?: [number, string][]
    image?: [number, number, number]
}
const latin = (value: string) => Buffer.from(value, "latin1")
export function pdf(pages: PdfPage[], outline: [string, number][] = []): Buffer {
    const objects: Buffer[] = []
    const add = (body: string | Buffer) => objects.push(typeof body === "string" ? latin(body) : body)
    const first = 4
    const pageId = (i: number) => first + i * 3
    const outlineId = first + pages.length * 3
    add(`<< /Type /Catalog /Pages 2 0 R ${outline.length ? `/Outlines ${outlineId} 0 R` : ""} >>`)
    add(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${pageId(i)} 0 R`).join(" ")}] >>`)
    add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>")
    pages.forEach((page, i) => {
        let y = 780
        const lines = (page.text ?? []).map(([size, value]) => {
            y -= size * 1.5
            return `BT /F1 ${size} Tf 1 0 0 1 40 ${y} Tm (${value.replace(/[\\()]/g, "\\$&")}) Tj ET`
        })
        const content = latin([...(page.image ? ["q 595 0 0 842 0 0 cm /Im Do Q"] : []), ...lines].join("\n"))
        add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${pageId(i) + 1} 0 R /Resources << /Font << /F1 3 0 R >> ${page.image ? `/XObject << /Im ${pageId(i) + 2} 0 R >>` : ""} >> >>`)
        add(Buffer.concat([latin(`<< /Length ${content.length} >>\nstream\n`), content, latin("\nendstream")]))
        const pixels = Buffer.from(Array.from({ length: 16 }, () => page.image ?? [0, 0, 0]).flat())
        add(Buffer.concat([latin(`<< /Type /XObject /Subtype /Image /Width 4 /Height 4 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Length ${pixels.length} >>\nstream\n`), pixels, latin("\nendstream")]))
    })
    if (outline.length) {
        add(`<< /Type /Outlines /First ${outlineId + 1} 0 R /Last ${outlineId + outline.length} 0 R /Count ${outline.length} >>`)
        outline.forEach(([title, page], i) => add(`<< /Title (${title}) /Parent ${outlineId} 0 R /Dest [${pageId(page - 1)} 0 R /Fit] ${i + 1 < outline.length ? `/Next ${outlineId + i + 2} 0 R` : ""} ${i ? `/Prev ${outlineId + i} 0 R` : ""} >>`))
    }
    const parts = [latin("%PDF-1.7\n")]
    const offsets: number[] = []
    let at = parts[0]!.length
    objects.forEach((body, i) => {
        const object = Buffer.concat([latin(`${i + 1} 0 obj\n`), body, latin("\nendobj\n")])
        offsets.push(at)
        at += object.length
        parts.push(object)
    })
    parts.push(latin(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${at}\n%%EOF`))
    return Buffer.concat(parts)
}

export interface ZipEntry {
    name: string
    data?: Buffer | string
    /** Atalho Unix. */
    link?: boolean
    encrypted?: boolean
    /** Tamanho mentiroso no cabeçalho. */
    declared?: number
}
export function zip(entries: ZipEntry[]): Buffer {
    const bodies: Buffer[] = []
    const central: Buffer[] = []
    let at = 0
    for (const { name, data = "", link, encrypted, declared } of entries) {
        const raw = Buffer.from(data as string)
        const packed = deflateRawSync(raw)
        const path = Buffer.from(name)
        const common = Buffer.alloc(26)
        common.writeUInt16LE(20, 0)
        common.writeUInt16LE(0x800 | (encrypted ? 1 : 0), 2)
        common.writeUInt16LE(8, 4)
        common.writeUInt32LE(crc32(raw), 10)
        common.writeUInt32LE(packed.length, 14)
        common.writeUInt32LE(declared ?? raw.length, 18)
        common.writeUInt16LE(path.length, 22)
        const local = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), common, path, packed])
        const head = Buffer.alloc(6)
        head.writeUInt32LE(0x02014b50, 0)
        head.writeUInt16LE((3 << 8) | 20, 4)
        const tail = Buffer.alloc(14)
        tail.writeUInt32LE(((link ? 0xa1ff : 0x81a4) << 16) >>> 0, 6)
        tail.writeUInt32LE(at, 10)
        central.push(Buffer.concat([head, common, tail, path]))
        bodies.push(local)
        at += local.length
    }
    const directory = Buffer.concat(central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0)
    end.writeUInt16LE(entries.length, 8)
    end.writeUInt16LE(entries.length, 10)
    end.writeUInt32LE(directory.length, 12)
    end.writeUInt32LE(at, 16)
    return Buffer.concat([...bodies, directory, end])
}

const paragraph = (text: string, style = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}<w:r><w:t>${text}</w:t></w:r></w:p>`
export const docx = (blocks: { heading?: string; text?: string; table?: string[][] }[]) =>
    zip([
        { name: "[Content_Types].xml", data: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>` },
        { name: "_rels/.rels", data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>` },
        {
            name: "word/document.xml",
            data: `<?xml version="1.0"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${blocks
                .map(({ heading, text, table }) => (heading ? paragraph(heading, "Heading1") : table ? `<w:tbl>${table.map((row) => `<w:tr>${row.map((cell) => `<w:tc>${paragraph(cell)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>` : paragraph(text!)))
                .join("")}</w:body></w:document>`,
        },
    ])
/** `more`: outras abas ("Aba 2", "Aba 3"…). */
export const xlsx = (rows: string[][], ...more: string[][][]) =>
    zip([
        { name: "[Content_Types].xml", data: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/></Types>` },
        { name: "xl/_rels/workbook.xml.rels", data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>${more.map((_, i) => `<Relationship Id="rId${i + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 2}.xml"/>`).join("")}</Relationships>` },
        { name: "xl/workbook.xml", data: `<?xml version="1.0"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Encontros" sheetId="1" r:id="rId1"/>${more.map((_, i) => `<sheet name="Aba ${i + 2}" sheetId="${i + 2}" r:id="rId${i + 2}"/>`).join("")}</sheets></workbook>` },
        ...[rows, ...more].map((rows, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: `<?xml version="1.0"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => `<c r="${String.fromCharCode(65 + c)}${r + 1}" t="inlineStr"><is><t>${value}</t></is></c>`).join("")}</row>`).join("")}</sheetData></worksheet>` })),
    ])

/** Frase longa e única, para o texto passar do mínimo de uma página nativa. */
export const filler = (seed: string, lines = 12): [number, string][] => Array.from({ length: lines }, (_, i) => [11, `Linha ${i + 1} de ${seed}: os viajantes seguem pela estrada antiga sem pressa alguma.`])
