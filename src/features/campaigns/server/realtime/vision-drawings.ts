import { Doc, encodeStateAsUpdate } from "yjs"
import type { Drawing } from "../../drawings/schema"
import { visibleShape, type Perspective } from "../vision-projection"
export function encodeDrawings(items: Iterable<Drawing>, view?: Perspective) {
    const doc = new Doc()
    try {
        const map = doc.getMap<Drawing>("drawings")
        doc.transact(() => {
            for (const d of items) if (!view || visibleShape(view, d.shape)) map.set(d.id, d)
        })
        return Buffer.from(encodeStateAsUpdate(doc)).toString("base64")
    } finally {
        doc.destroy()
    }
}
