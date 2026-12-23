/** Carrega o pdf.js com o worker dele. Só existe no navegador. */
export async function loadPdfjs() {
    // O bloco positivo tira o `new URL` do bundle do servidor, onde o Webpack recusa o worker (o pacote é externo lá).
    if (typeof window !== "undefined") {
        const lib = await import("pdfjs-dist")
        lib.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString()
        return lib
    }
    throw new Error("O pdf.js só abre no navegador.")
}
