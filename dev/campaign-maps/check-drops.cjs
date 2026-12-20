// node dev/campaign-maps/check-drops.cjs <DND96_OUT> [ffmpeg]
const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const [, , dir, ffmpeg = "ffmpeg"] = process.argv
const { samples, drops, points, deliveries } = JSON.parse(require("node:fs").readFileSync(`${dir}/drops.json`))
const { visible, hidden, box, viewport } = points
const scale = Math.min(980 / viewport[0], 720 / viewport[1], 1)
const pixels = [visible, hidden].map(([x, y]) => [Math.round((box.x + x) * scale), Math.round((box.y + y) * scale)])
const frames = execFileSync(
    ffmpeg,
    [
        "-loglevel",
        "error",
        "-i",
        `${dir}/drops.webm`,
        "-vf",
        `crop=iw:2:0:${pixels[0][1] & ~1}`,
        "-pix_fmt",
        "rgb24",
        "-f",
        "rawvideo",
        "pipe:1",
    ],
    { maxBuffer: 128 * 1024 * 1024 },
)
const values = []
for (let offset = 0; offset < frames.length; offset += 980 * 2 * 3) {
    // Marcador verde exclusivo da série (descarte também a página branca de carregamento).
    const [r, g, b] = frames.subarray(offset + 15, offset + 18)
    if (g < 190 || r > 65 || b > 65) continue
    values.push(pixels.map(([x]) => Math.max(...frames.subarray(offset + x * 3, offset + x * 3 + 3))))
}
const first = drops.map((d) => d.positions[0][0])
const acks = deliveries
    .filter((d) => d.kind === "tokens:move")
    .slice(1)
    .map((d) => d.ms)
assert.equal(first.length, 20)
assert(first.every((t, i) => t < acks[i]))
for (const [i, drop] of drops.entries()) {
    // A próxima captura pode começar depois da confirmação.
    assert(drop.positions.every(([ms, x]) => ms >= acks[i] || x === drop.positions[0][1]))
}
const range = (ns) => [Math.min(...ns), Math.max(...ns)]
console.log({ samples: samples.length, first: range(first), acks: range(acks), pixels, frames: values.length })
assert(values.length > 20)
console.log({ visible: range(values.map((v) => v[0])), hidden: range(values.map((v) => v[1])) })
assert(values.every(([lit, dark]) => lit > 60 && dark < 40))
