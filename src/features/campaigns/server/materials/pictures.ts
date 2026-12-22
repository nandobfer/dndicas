import sharp from "sharp"
import { MATERIAL_LIMITS } from "../../materials/constants"
import type { VersionDoc } from "../../models/materials"
import type { Reader } from "./readers/reader-pool"
import { ReaderError } from "./readers/types"

const MAX_SIDE = 2000

/** Confere se a imagem abre e se cabe no limite, sem decodificá-la inteira. */
export async function inspectImage(file: string) {
    try {
        const { width, height } = await sharp(file, { limitInputPixels: MATERIAL_LIMITS.imagePixels }).metadata()
        if (!width || !height) throw new ReaderError("corrupted")
        if (width * height > MATERIAL_LIMITS.imagePixels) throw new ReaderError("too-large")
    } catch (error) {
        throw error instanceof ReaderError ? error : new ReaderError("corrupted")
    }
}

/** Página ou imagem como vai para a IA: sem metadados e no tamanho que os modelos leem. */
export async function pictureOf(version: Pick<VersionDoc, "kind">, file: string, n: number, reader: Reader | null): Promise<{ data: Uint8Array; mediaType: string }> {
    if (version.kind === "pdf") {
        if (!reader) throw new ReaderError("internal")
        return { data: await reader.run({ type: "render", page: n }), mediaType: "image/png" }
    }
    try {
        const data = await sharp(file, { limitInputPixels: MATERIAL_LIMITS.imagePixels }).rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 88 }).toBuffer()
        return { data: new Uint8Array(data), mediaType: "image/jpeg" }
    } catch {
        throw new ReaderError("corrupted")
    }
}
