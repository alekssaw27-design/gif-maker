/* ============================================================
   GIF MAKER — стиль Gifius + встроенный GIF-энкодер
   Загрузка, drag&drop, Ctrl+V (скриншоты), сортировка кадров.
   ============================================================ */

// === Настройки по умолчанию ===
const DEFAULT_FPS = 2;

// === Состояние ===
const state = {
    images: [],
    previews: [],
    isEncoding: false,
    previewUrl: null,
    previewToken: 0,
    lightboxZoom: 1,
    dragFromIndex: null,
};

// === DOM ===
const dropZone         = document.getElementById('dropZone');
const fileInput        = document.getElementById('fileInput');
const chooseBtn        = document.getElementById('chooseBtn');
const pasteBtn         = document.getElementById('pasteBtn');
const previewContainer = document.getElementById('previewContainer');
const frameStrip       = document.getElementById('frameStrip');
const countInfo        = document.getElementById('countInfo');
const sizeInfo         = document.getElementById('sizeInfo');
const widthInput       = document.getElementById('widthInput');
const widthNum         = document.getElementById('widthNum');
const heightInput      = document.getElementById('heightInput');
const heightNum        = document.getElementById('heightNum');
const proportional     = document.getElementById('proportional');
const resetBtn         = document.getElementById('resetBtn');
const fpsInput         = document.getElementById('fpsInput');
const fpsNum           = document.getElementById('fpsNum');
const bgColor          = document.getElementById('bgColor');
const saveBtn          = document.getElementById('saveBtn');
const clearBtn         = document.getElementById('clearBtn');
const progressWrap     = document.getElementById('progressWrap');
const progressFill     = document.getElementById('progressFill');
const progressText     = document.getElementById('progressText');
const lightboxBtn      = document.getElementById('lightboxBtn');
const fsBtn            = document.getElementById('fsBtn');
const lightbox         = document.getElementById('lightbox');
const lightboxClose    = document.getElementById('lightboxClose');
const lightboxImage    = document.getElementById('lightboxImage');

/* ============================================================
   0. ТЕМА (light/dark) + шахматный фон для прозрачности
   ============================================================ */
const themeBtn = document.getElementById('themeBtn');
const transparent = document.getElementById('transparent');
const transparentColor = document.getElementById('transparentColor');

function applyTheme(dark) {
    document.body.classList.toggle('dark', dark);
    if (themeBtn) {
        themeBtn.textContent = dark ? '☀️' : '🌙';
        themeBtn.title = dark ? 'Светлая тема' : 'Тёмная тема';
    }
}

const savedTheme = localStorage.getItem('gifmaker-theme');
applyTheme(savedTheme === 'dark');

themeBtn.addEventListener('click', () => {
    const isDark = !document.body.classList.contains('dark');
    applyTheme(isDark);
    localStorage.setItem('gifmaker-theme', isDark ? 'dark' : 'light');
});

function updatePreviewBackground() {
    previewContainer.classList.toggle('checker', transparent.checked);
}
transparent.addEventListener('change', updatePreviewBackground);
updatePreviewBackground();

/* ============================================================
   1. ВЫБОР ФАЙЛОВ — ТОЛЬКО КНОПКА
   ============================================================ */
chooseBtn.addEventListener('click', e => {
    e.stopPropagation();
    fileInput.click();
});

fileInput.addEventListener('change', e => {
    handleFiles([...e.target.files], 'выбор файлов');
    e.target.value = '';
});

/* ============================================================
   2. DRAG & DROP
   ============================================================ */
['dragover', 'dragenter'].forEach(ev =>
    dropZone.addEventListener(ev, e => {
        e.preventDefault();
        e.stopPropagation();
        dropZone.classList.add('dragover');
    })
);

['dragleave', 'dragend'].forEach(ev =>
    dropZone.addEventListener(ev, e => {
        e.preventDefault();
        e.stopPropagation();
        if (!dropZone.contains(e.relatedTarget)) {
            dropZone.classList.remove('dragover');
        }
    })
);

dropZone.addEventListener('drop', e => {
    e.preventDefault();
    e.stopPropagation();
    dropZone.classList.remove('dragover');
    const files = collectImageFiles(e.dataTransfer);
    if (files.length) handleFiles(files, 'перетаскивание');
});

['dragover', 'drop'].forEach(ev =>
    window.addEventListener(ev, e => {
        if (!dropZone.contains(e.target)) e.preventDefault();
    })
);

/* ============================================================
   3. ВСТАВКА ИЗ БУФЕРА (скриншоты)
   ============================================================ */
function collectImageFiles(dt) {
    if (!dt) return [];
    const out = [];

    if (dt.items) {
        for (const it of dt.items) {
            if (it.kind === 'file' && it.type.startsWith('image/')) {
                const f = it.getAsFile();
                if (f) out.push(f);
            }
        }
    }

    if (!out.length && dt.files) {
        for (const f of dt.files) {
            if (f.type.startsWith('image/')) out.push(f);
        }
    }

    return out;
}

document.addEventListener('paste', async e => {
    let files = collectImageFiles(e.clipboardData);

    if (!files.length && navigator.clipboard && navigator.clipboard.read) {
        try {
            const items = await navigator.clipboard.read();
            for (const item of items) {
                for (const type of item.types) {
                    if (type.startsWith('image/')) {
                        const blob = await item.getType(type);
                        files.push(new File(
                            [blob],
                            `screenshot_${Date.now()}.${(type.split('/')[1] || 'png')}`,
                            { type }
                        ));
                    }
                }
            }
        } catch (err) {
            console.warn('Clipboard API недоступен:', err);
        }
    }

    if (files.length) {
        e.preventDefault();
        handleFiles(files, 'вставка из буфера');
    }
});

pasteBtn.addEventListener('click', async () => {
    if (!navigator.clipboard || !navigator.clipboard.read) {
        showToast('Браузер не умеет читать буфер — используйте Ctrl+V', 3000);
        return;
    }
    try {
        const items = await navigator.clipboard.read();
        const files = [];
        for (const item of items) {
            for (const type of item.types) {
                if (type.startsWith('image/')) {
                    const blob = await item.getType(type);
                    files.push(new File(
                        [blob],
                        `screenshot_${Date.now()}.${(type.split('/')[1] || 'png')}`,
                        { type }
                    ));
                }
            }
        }
        if (files.length) {
            handleFiles(files, 'вставка из буфера (кнопка)');
        } else {
            showToast('В буфере нет изображений', 2500);
        }
    } catch (err) {
        console.warn('Ошибка чтения буфера:', err);
        showToast('Нет доступа к буферу. Нажмите Ctrl+V на странице', 3000);
    }
});

/* ============================================================
   4. ОБРАБОТКА ФАЙЛОВ
   ============================================================ */
async function handleFiles(fileList, sourceLabel = '') {
    const files = [...fileList].filter(f => f && f.type.startsWith('image/'));
    if (!files.length) {
        alert('Изображения не найдены.');
        return;
    }

    const loaded = [];
    for (const file of files) {
        try {
            const img = await loadImage(file);
            const preview = makePreviewDataURL(img);
            loaded.push({ img, preview });
        } catch (err) {
            console.warn('Не удалось загрузить:', file.name, err);
        }
    }
    if (!loaded.length) {
        alert('Не удалось декодировать изображения.');
        return;
    }

    state.images.push(...loaded.map(l => l.img));
    state.previews.push(...loaded.map(l => l.preview));

    if (proportional.checked && state.images.length === loaded.length) {
        autoHeightFromFirst();
    }

    renderUI();

    if (sourceLabel) showToast(`Добавлено ${loaded.length} кадр(ов) · ${sourceLabel}`);
    if (state.images.length < 2) showToast('Добавьте ещё одно изображение', 2500);
}

function loadImage(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file);
        const img = new Image();
        img.onload = () => {
            URL.revokeObjectURL(url);
            resolve(img);
        };
        img.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('decode'));
        };
        img.src = url;
    });
}

function makePreviewDataURL(img) {
    const size = 72;
    const r = img.width / img.height;
    const w = r >= 1 ? size : Math.round(size * r);
    const h = r >= 1 ? Math.round(size / r) : size;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/png');
}

/* ============================================================
   5. АВТО-ВЫСОТА ПО ПРОПОРЦИЯМ ПЕРВОГО ИЗОБРАЖЕНИЯ
   ============================================================ */
function autoHeightFromFirst() {
    if (!state.images.length) return;
    const first = state.images[0];
    const w = parseInt(widthInput.value, 10);
    const h = Math.max(64, Math.round(w * (first.height / first.width)));
    heightInput.value = h;
    heightNum.value = h;
}

/* ============================================================
   6. UI
   ============================================================ */
function renderUI() {
    const n = state.images.length;

    countInfo.textContent = `Кадров: ${n}`;
    saveBtn.disabled = n < 2;
    lightboxBtn.disabled = n < 2;
    fsBtn.disabled = n < 2;

    renderFrameStrip();
    schedulePreviewRender();
}

function renderFrameStrip() {
    frameStrip.innerHTML = '';
    state.previews.forEach((url, idx) => {
        const thumb = document.createElement('div');
        thumb.className = 'frame-thumb';
        thumb.draggable = true;
        thumb.dataset.index = idx;
        thumb.title = `Кадр ${idx + 1} — перетащите, чтобы изменить порядок`;

        const img = document.createElement('img');
        img.src = url;
        img.draggable = false;
        thumb.appendChild(img);

        const idxBadge = document.createElement('span');
        idxBadge.className = 'frame-index';
        idxBadge.textContent = idx + 1;
        thumb.appendChild(idxBadge);

        const rm = document.createElement('button');
        rm.className = 'remove-btn';
        rm.textContent = '✕';
        rm.title = 'Удалить';
        rm.addEventListener('click', e => {
            e.stopPropagation();
            removeFrame(idx);
        });
        thumb.appendChild(rm);

        thumb.addEventListener('dragstart', e => {
            state.dragFromIndex = idx;
            thumb.classList.add('dragging');
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', String(idx));
        });

        thumb.addEventListener('dragend', () => {
            thumb.classList.remove('dragging');
            state.dragFromIndex = null;
            document.querySelectorAll('.frame-thumb')
                .forEach(t => t.classList.remove('drag-over'));
        });

        thumb.addEventListener('dragover', e => {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'move';
            thumb.classList.add('drag-over');
        });

        thumb.addEventListener('dragleave', () => {
            thumb.classList.remove('drag-over');
        });

        thumb.addEventListener('drop', e => {
            e.preventDefault();
            thumb.classList.remove('drag-over');
            if (state.dragFromIndex === null) return;
            const toIndex = idx;
            const from = state.dragFromIndex;
            if (from === toIndex) return;

            const [movedImg] = state.images.splice(from, 1);
            const [movedPrev] = state.previews.splice(from, 1);
            state.images.splice(toIndex, 0, movedImg);
            state.previews.splice(toIndex, 0, movedPrev);
            renderUI();
        });

        frameStrip.appendChild(thumb);
    });
}

function removeFrame(idx) {
    state.images.splice(idx, 1);
    state.previews.splice(idx, 1);
    renderUI();
}

clearBtn.addEventListener('click', () => {
    if (!confirm('Удалить все кадры?')) return;
    state.images = [];
    state.previews = [];
    frameStrip.innerHTML = '';
    if (state.previewUrl) {
        URL.revokeObjectURL(state.previewUrl);
        state.previewUrl = null;
    }
    previewContainer.innerHTML = `
        <div class="preview-placeholder">
            <div class="ph-icon">🖼</div>
            <p>Перетащите картинки сюда или нажмите «Загрузить картинки»</p>
            <p class="ph-hint">
                Вставка скриншота: <kbd>Ctrl</kbd>+<kbd>V</kbd> · можно копировать картинку из браузера и вставлять
            </p>
        </div>`;
    renderUI();
});

/* ============================================================
   7. ПРЕДПРОСМОТР
   ============================================================ */
let previewTimer = null;

function schedulePreviewRender() {
    if (previewTimer) clearTimeout(previewTimer);
    previewTimer = setTimeout(renderGifPreview, 300);
}

async function renderGifPreview() {
    if (state.images.length < 2) {
        previewContainer.innerHTML = `
            <div class="preview-placeholder">
                <div class="ph-icon">🖼</div>
                <p>Перетащите картинки сюда или нажмите «Загрузить картинки»</p>
                <p class="ph-hint">
                    Вставка скриншота: <kbd>Ctrl</kbd>+<kbd>V</kbd> · можно копировать картинку из браузера и вставлять
                </p>
            </div>`;
        sizeInfo.textContent = '—';
        return;
    }

    const token = ++state.previewToken;
    previewContainer.innerHTML = '<div class="preview-spinner">Генерация предпросмотра…</div>';

    try {
        const first = state.images[0];

        const targetW = parseInt(widthInput.value, 10);
        const targetH = proportional.checked
            ? Math.round(targetW * (first.height / first.width))
            : parseInt(heightInput.value, 10);

        // Реальный размер поля
        const box = previewContainer.getBoundingClientRect();
        const boxW = Math.max(1, Math.floor(box.width - 16));
        const boxH = Math.max(1, Math.floor(box.height - 16));

        // Ограничиваем только то, что НЕ влезает в поле.
        // Всё, что меньше — оставляем как есть (маленькие GIF видны маленькими).
        const fit = Math.min(1, boxW / targetW, boxH / targetH);
        const dispW = Math.max(1, Math.round(targetW * fit));
        const dispH = Math.max(1, Math.round(targetH * fit));

        const mode = document.querySelector('input[name="fitMode"]:checked').value;
        const fps = parseInt(fpsInput.value, 10);
        const delay = Math.max(2, Math.round(100 / fps));

        // Кодируем превью в размере, пригодном для показа
        // (не меньше 64, но и не больше дисплейного)
        const encW = Math.max(64, dispW);
        const encH = Math.max(64, dispH);

        const blob = await encodeGifBlob(
            state.images, encW, encH, mode, bgColor.value, delay
        );

        if (token !== state.previewToken) return;

        if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
        state.previewUrl = URL.createObjectURL(blob);

        previewContainer.innerHTML = '';
        const im = document.createElement('img');
        im.src = state.previewUrl;
        im.alt = 'GIF preview';
        // Ключевое: размер отображения = дисплейному размеру
        im.style.width = dispW + 'px';
        im.style.height = dispH + 'px';
        previewContainer.appendChild(im);

        sizeInfo.textContent = `${targetW}×${targetH}`;

        if (!lightbox.classList.contains('hidden')) refreshLightboxImage();
    } catch (err) {
        console.error('Ошибка предпросмотра:', err);
        if (token !== state.previewToken) return;
        previewContainer.innerHTML = `<div class="preview-placeholder">Ошибка: ${err.message}</div>`;
    }
}

/* ============================================================
   8. ОТРИСОВКА КАДРА
   ============================================================ */
function drawFrame(ctx, img, W, H, mode, bg) {
    if (mode === 'none') {
        ctx.drawImage(img, 0, 0);
        return;
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    const ir = img.width / img.height;
    const tr = W / H;
    let dw, dh;

    if (mode === 'cover') {
        if (ir > tr) { dh = H; dw = dh * ir; }
        else { dw = W; dh = dw / ir; }
    } else {
        if (ir > tr) { dw = W; dh = dw / ir; }
        else { dh = H; dw = dh * ir; }
    }

    const dx = (W - dw) / 2;
    const dy = (H - dh) / 2;
    ctx.drawImage(img, dx, dy, dw, dh);
}

/* ============================================================
   9. НАСТРОЙКИ
   ============================================================ */
widthInput.addEventListener('input', () => {
    widthNum.value = widthInput.value;
    if (proportional.checked) autoHeightFromFirst();
    schedulePreviewRender();
});

widthNum.addEventListener('change', () => {
    let v = parseInt(widthNum.value, 10);
    if (isNaN(v)) v = 640;
    v = Math.max(64, Math.min(1280, v));
    widthInput.value = v;
    widthNum.value = v;
    if (proportional.checked) autoHeightFromFirst();
    schedulePreviewRender();
});

heightInput.addEventListener('input', () => {
    heightNum.value = heightInput.value;
    schedulePreviewRender();
});

heightNum.addEventListener('change', () => {
    let v = parseInt(heightNum.value, 10);
    if (isNaN(v)) v = 360;
    v = Math.max(64, Math.min(1280, v));
    heightInput.value = v;
    heightNum.value = v;
    schedulePreviewRender();
});

proportional.addEventListener('change', () => {
    heightInput.disabled = proportional.checked;
    heightNum.disabled = proportional.checked;
    if (proportional.checked) autoHeightFromFirst();
    schedulePreviewRender();
});

fpsInput.addEventListener('input', () => {
    fpsNum.value = fpsInput.value;
    schedulePreviewRender();
});

fpsNum.addEventListener('change', () => {
    let v = parseInt(fpsNum.value, 10);
    if (isNaN(v)) v = DEFAULT_FPS;
    v = Math.max(1, Math.min(60, v));
    fpsInput.value = v;
    fpsNum.value = v;
    schedulePreviewRender();
});

bgColor.addEventListener('input', schedulePreviewRender);

document.querySelectorAll('input[name="fitMode"]').forEach(r =>
    r.addEventListener('change', schedulePreviewRender)
);

resetBtn.addEventListener('click', () => {
    widthInput.value = 640;
    widthNum.value = 640;
    proportional.checked = true;
    heightInput.disabled = true;
    heightNum.disabled = true;
    autoHeightFromFirst();

    fpsInput.value = DEFAULT_FPS;
    fpsNum.value = DEFAULT_FPS;

    bgColor.value = '#ffffff';
    transparent.checked = false;
    transparentColor.value = '#ffffff';
    updatePreviewBackground();

    document.querySelector('input[name="fitMode"][value="contain"]').checked = true;
    schedulePreviewRender();
    showToast('Настройки сброшены');
});

/* ============================================================
   10. СОХРАНЕНИЕ ФИНАЛЬНОГО GIF
   ============================================================ */
saveBtn.addEventListener('click', encodeFinal);

async function encodeFinal() {
    if (state.isEncoding || state.images.length < 2) return;
    state.isEncoding = true;
    saveBtn.disabled = true;
    progressWrap.classList.remove('hidden');
    progressFill.style.width = '0%';
    progressText.textContent = 'Кодирование… 0%';

    try {
        const targetW = parseInt(widthInput.value, 10);
        const first = state.images[0];
        const targetH = proportional.checked
            ? Math.round(targetW * (first.height / first.width))
            : parseInt(heightInput.value, 10);
        const mode = document.querySelector('input[name="fitMode"]:checked').value;
        const fps = parseInt(fpsInput.value, 10);
        const delay = Math.max(2, Math.round(100 / fps));

        const blob = await encodeGifBlob(
            state.images, targetW, targetH, mode, bgColor.value, delay,
            pct => {
                progressFill.style.width = pct + '%';
                progressText.textContent = `Кодирование… ${pct}%`;
            }
        );

        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `animation_${Date.now()}.gif`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);

        progressFill.style.width = '100%';
        progressText.textContent = 'Готово! Файл сохранён.';
        showToast('GIF сохранён 📥');
    } catch (err) {
        console.error(err);
        alert('Ошибка создания GIF: ' + err.message);
        progressWrap.classList.add('hidden');
    } finally {
        state.isEncoding = false;
        saveBtn.disabled = false;
    }
}

/* ============================================================
   11. ЛАЙТБОКС И FULLSCREEN
   ============================================================ */
function openLightbox() {
    if (!state.previewUrl) {
        showToast('Сначала загрузите 2+ изображения', 2000);
        return;
    }
    state.lightboxZoom = 1;
    lightbox.classList.remove('hidden');
    lightbox.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    refreshLightboxImage();
}

function closeLightbox() {
    lightbox.classList.add('hidden');
    lightbox.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
}

function refreshLightboxImage() {
    lightboxImage.innerHTML = '';
    if (!state.previewUrl) return;
    const im = document.createElement('img');
    im.src = state.previewUrl;
    im.alt = 'GIF preview fullscreen';
    im.style.transform = `scale(${state.lightboxZoom})`;
    lightboxImage.appendChild(im);
}

lightboxBtn.addEventListener('click', openLightbox);
lightboxClose.addEventListener('click', closeLightbox);

lightbox.addEventListener('click', e => {
    if (e.target === lightbox || e.target === lightboxImage) closeLightbox();
});

document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !lightbox.classList.contains('hidden')) {
        closeLightbox();
    }
});

lightboxImage.addEventListener('wheel', e => {
    if (lightbox.classList.contains('hidden')) return;
    e.preventDefault();
    const delta = e.deltaY < 0 ? 0.15 : -0.15;
    state.lightboxZoom = Math.min(5, Math.max(0.3, state.lightboxZoom + delta));
    const im = lightboxImage.querySelector('img');
    if (im) im.style.transform = `scale(${state.lightboxZoom})`;
}, { passive: false });

fsBtn.addEventListener('click', async () => {
    const el = previewContainer;
    if (!document.fullscreenElement) {
        try {
            await el.requestFullscreen();
            el.classList.add('fullscreen-mode');
        } catch (err) {
            console.warn('Fullscreen API недоступен:', err);
            showToast('Браузер не разрешил полноэкранный режим', 2000);
        }
    } else {
        document.exitFullscreen();
    }
});

document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) {
        previewContainer.classList.remove('fullscreen-mode');
        fsBtn.textContent = '🖥';
    }
});

/* ============================================================
   12. ВСТРОЕННЫЙ GIF-ЭНКОДЕР
   ============================================================ */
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

function buildGif(frames, width, height, globalPalette, delayCs) {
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
        push(0x21, 0xf9, 0x04, 0x00);
        push16(frame.delayCs);
        push(0x00, 0x00);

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

async function encodeGifBlob(images, width, height, mode, bg, delayCs, onProgress) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const framePixels = [];
    for (let i = 0; i < images.length; i++) {
        drawFrame(ctx, images[i], width, height, mode, bg);
        const data = ctx.getImageData(0, 0, width, height).data;
        framePixels.push(data);
        if (onProgress) onProgress(Math.round((i + 1) / images.length * 30));
    }

    const palette = buildPalette(framePixels[0], 255);
    if (palette.length < 256) palette.push([255, 255, 255]);
    while (palette.length < 2) palette.push([0, 0, 0]);

    const mapper = buildColorMapper(palette);
    const minCodeSize = Math.max(2, Math.ceil(Math.log2(palette.length)));

    const frames = [];
    for (let f = 0; f < framePixels.length; f++) {
        const px = framePixels[f];
        const indices = new Uint8Array(width * height);
        for (let p = 0, i = 0; p < indices.length; p++, i += 4) {
            indices[p] = mapper(px[i], px[i + 1], px[i + 2]);
        }
        const lzwBytes = lzwEncode(indices, minCodeSize);
        frames.push({ lzwBytes, delayCs });
        if (onProgress) onProgress(30 + Math.round((f + 1) / framePixels.length * 70));
    }

    const gifBytes = buildGif(frames, width, height, palette, delayCs);
    return new Blob([gifBytes], { type: 'image/gif' });
}

/* ============================================================
   13. ТОСТЫ
   ============================================================ */
let toastTimer = null;

function showToast(text, duration = 1800) {
    const existing = document.querySelector('.paste-indicator');
    if (existing) existing.remove();
    if (toastTimer) clearTimeout(toastTimer);

    const toast = document.createElement('div');
    toast.className = 'paste-indicator';
    toast.textContent = text;
    document.body.appendChild(toast);

    toastTimer = setTimeout(() => toast.remove(), duration);
}

/* ============================================================
   14. ПЕРЕСЧЁТ ПРЕВЬЮ ПРИ ИЗМЕНЕНИИ ОКНА
   ============================================================ */
let resizeTimer = null;
window.addEventListener('resize', () => {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
        if (state.images.length >= 2) schedulePreviewRender();
    }, 150);
});

/* ============================================================
   15. СТАРТОВЫЕ ЗНАЧЕНИЯ
   ============================================================ */
widthInput.value = 640;
widthNum.value = 640;
