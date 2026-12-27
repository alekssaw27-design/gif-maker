/* ============================================================
   Web Worker для кодирования GIF.
   Получает от основного потока:
     {
       images: [{ data: Uint8ClampedArray, width, height }, ...],
       width, height,
       delayCs,
       transparentColor: [r,g,b] | null,
       onProgress? (не передаётся, прогресс отправляется сообщениями)
     }
   Возвращает:
     { type: 'progress', pct: 0..100 }
     { type: 'done', buffer: ArrayBuffer }
     { type: 'error', message }
   ============================================================ */

// --- Вспомогательные функции (дубликат из app.js, чтобы Worker был автономным) ---

function pushBytes(target, source) {
    for (let i = 0; i < source.length; i++) {
        target.push(source[i]);
    }
}

function buildPalette(pixelData, maxColors = 256) {
    const colorCount = new Map();
    for (let i = 0; i < pixelData.length; i += 4) {
        const key = (pixelData[i] >> 3 << 10) |
                    (pixelData[i + 1] >> 3 << 5) |
                    (pixelData[i + 2] >> 3);
        colorCount.set(key, (colorCount.get(key) || 0) + 1);
    }
    const sorted = [...colorCount.entries()].sort((a, b) => b[1] - a[1]);
    const palette = [];
    const usedKeys = new Set();
    for (const [key] of sorted) {
        if (palette.length >= maxColors) break;
        if (usedKeys.has(key)) continue;
        usedKeys.add(key);
        const r = ((key >> 10) & 0x1f) << 3;
        const g = ((key >> 5) & 0x1f) << 3;
        const b = (key & 0x1f) << 3;
        palette.push([r, g, b]);
    }
    return palette;
}

function buildColorMapper(palette) {
    const cache = new Map();
    return (r, g, b) => {
        const k = (r >> 3 << 10) | (g >> 3 << 5) | (b >> 3);
        if (cache.has(k)) return cache.get(k);
        let best = 0, bestDist = Infinity;
        for (let i = 0; i < palette.length; i++) {
            const dr = palette[i][0] - r;
            const dg = palette[i][1] - g;
            const db = palette[i][2] - b;
            const d = dr * dr + dg * dg + db * db;
            if (d < bestDist) { bestDist = d; best = i; }
        }
        cache.set(k, best);
        return best;
    };
}

function lzwEncode(indices, minCodeSize) {
    const clearCode = 1 << minCodeSize;
    const eoiCode = clearCode + 1;
    let codeSize = minCodeSize + 1;
    let nextCode = eoiCode + 1;
    const dict = new Map();

    function resetDict() {
        dict.clear();
        for (let i = 0; i < clearCode; i++) {
            dict.set(String.fromCharCode(i), i);
        }
        codeSize = minCodeSize + 1;
        nextCode = eoiCode + 1;
    }

    const out = [];
    let bitBuf = 0, bitCount = 0;
    function writeCode(code, size) {
        bitBuf |= code << bitCount;
        bitCount += size;
        while (bitCount >= 8) {
            out.push(bitBuf & 0xff);
            bitBuf >>= 8;
            bitCount -= 8;
        }
    }

    resetDict();
    writeCode(clearCode, codeSize);

    let prefix = '';
    for (let i = 0; i < indices.length; i++) {
        const ch = String.fromCharCode(indices[i]);
        const combined = prefix + ch;
        if (dict.has(combined)) {
            prefix = combined;
        } else {
            writeCode(dict.get(prefix), codeSize);
            if (nextCode < 4096) {
                dict.set(combined, nextCode++);
                if (nextCode > (1 << codeSize) && codeSize < 12) codeSize++;
            } else {
                writeCode(clearCode, codeSize);
                resetDict();
                writeCode(clearCode, codeSize);
            }
            prefix = ch;
        }
    }
    if (prefix !== '') writeCode(dict.get(prefix), codeSize);
    writeCode(eoiCode, codeSize);
    if (bitCount > 0) out.push(bitBuf & 0xff);

    const result = [minCodeSize];
    for (let i = 0; i < out.length; i += 255) {
        const chunkLen = Math.min(255, out.length - i);
        result.push(chunkLen);
        for (let j = 0; j < chunkLen; j++) {
            result.push(out[i + j]);
        }
    }
    result.push(0);
    return result;
}

function buildGif(frames, width, height, globalPalette, delayCs, transparentIndex) {
    const bytes = [];
    const push = (...b) => { for (const v of b) bytes.push(v & 0xff); };
    const pushStr = s => {
        for (let i = 0; i < s.length; i++) bytes.push(s.charCodeAt(i));
    };
    const push16 = n => {
        bytes.push(n & 0xff, (n >> 8) & 0xff);
    };

    pushStr('GIF89a');
    push16(width);
    push16(height);

    const palBits = Math.max(1, Math.ceil(Math.log2(globalPalette.length))) - 1;
    const flags = 0x80 | (palBits << 4) | palBits;
    push(flags, 0, 0);

    const gctSize = 1 << (palBits + 1);
    for (let i = 0; i < gctSize; i++) {
        const c = globalPalette[i] || [0, 0, 0];
        push(c[0], c[1], c[2]);
    }

    push(0x21, 0xff, 0x0b);
    pushStr('NETSCAPE2.0');
    push(0x03, 0x01, 0x00, 0x00, 0x00);

    for (const frame of frames) {
        // Graphic Control Extension
        // Флаги: 0x09 = disposal=2 (restore to background) + transparent flag
        // Без прозрачности: 0x04 = disposal=1 (do not dispose) + нет прозрачности
        let gceFlags;
        let transIdx = 0;
        if (transparentIndex !== null && transparentIndex >= 0) {
            // disposal = 2 (restore to background), transparent color flag = 1
            gceFlags = (2 << 2) | 0x01;
            transIdx = transparentIndex;
        } else {
            // disposal = 1 (do not dispose), transparent flag = 0
            gceFlags = (1 << 2);
        }
        push(0x21, 0xf9, 0x04, gceFlags);
        push16(frame.delayCs);
        push(transIdx);
        push(0x00);

        // Image Descriptor
        push(0x2c);
        push16(0);
        push16(0);
        push16(width);
        push16(height);
        push(0x00);

        pushBytes(bytes, frame.lzwBytes);
    }

    push(0x3b);
    return new Uint8Array(bytes);
}

// --- Основная логика Worker ---

self.onmessage = function(e) {
    const { images, width, height, delayCs, transparentColor } = e.data;

    try {
        // 1. Палитра по первому кадру
        const palette = buildPalette(images[0].data, 255);
        if (palette.length < 256) palette.push([255, 255, 255]);
        while (palette.length < 2) palette.push([0, 0, 0]);

        // 2. Индекс прозрачного цвета
        let transparentIndex = null;
        if (transparentColor) {
            // Находим ближайший цвет в палитре к transparentColor
            let best = 0, bestDist = Infinity;
            for (let i = 0; i < palette.length; i++) {
                const dr = palette[i][0] - transparentColor[0];
                const dg = palette[i][1] - transparentColor[1];
                const db = palette[i][2] - transparentColor[2];
                const d = dr * dr + dg * dg + db * db;
                if (d < bestDist) { bestDist = d; best = i; }
            }
            transparentIndex = best;
        }

        // 3. Кодируем каждый кадр
        const mapper = buildColorMapper(palette);
        const minCodeSize = Math.max(2, Math.ceil(Math.log2(palette.length)));

        const frames = [];
        for (let f = 0; f < images.length; f++) {
            const px = images[f].data;
            const indices = new Uint8Array(width * height);

            for (let p = 0, i = 0; p < indices.length; p++, i += 4) {
                if (transparentColor) {
                    // Сравниваем с transparentColor с допуском (чтобы уловить сглаживание)
                    const dr = Math.abs(px[i] - transparentColor[0]);
                    const dg = Math.abs(px[i + 1] - transparentColor[1]);
                    const db = Math.abs(px[i + 2] - transparentColor[2]);
                    if (dr < 16 && dg < 16 && db < 16) {
                        indices[p] = transparentIndex;
                        continue;
                    }
                }
                indices[p] = mapper(px[i], px[i + 1], px[i + 2]);
            }

            const lzwBytes = lzwEncode(indices, minCodeSize);
            frames.push({ lzwBytes, delayCs });

            self.postMessage({
                type: 'progress',
                pct: Math.round((f + 1) / images.length * 100)
            });
        }

        // 4. Сборка GIF
        const gifBytes = buildGif(frames, width, height, palette, delayCs, transparentIndex);

        self.postMessage(
            { type: 'done', buffer: gifBytes.buffer },
            [gifBytes.buffer]
        );
    } catch (err) {
        self.postMessage({ type: 'error', message: err.message || String(err) });
    }
};
