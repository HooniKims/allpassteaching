import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const HWP_CONTENT_TYPE = 'application/x-hwp';

// Share only the initialized engine. Each download owns and frees its documents.
let engine;
async function loadEngine() {
    const [core, wasm] = await Promise.all([
        import('@rhwp/core'),
        readFile(path.join(process.cwd(), 'node_modules/@rhwp/core/rhwp_bg.wasm')),
    ]);
    await core.default({ module_or_path: wasm });
    return core.HwpDocument;
}

// All the app's templates have one section with top-level, editable tables.
function tableLayout(document) {
    return JSON.parse(document.getObjects())
        .filter(item => item.kind === 'table')
        .map(({ para, controlIndex }) => [para, controlIndex, document.getTableDimensions(0, para, controlIndex)]);
}

function convert(HwpDocument, hwpx) {
    const source = new HwpDocument(hwpx);
    let result;
    let saved;
    try {
        const text = source.getTextFileUnicode();
        const tables = tableLayout(source);
        if (source.getSourceFormat() !== 'hwpx' || source.getSectionCount() !== 1 || !JSON.parse(text).trim() || !tables.length) {
            throw new Error('한글 문서 원본을 확인할 수 없습니다.');
        }
        result = source.exportHwpWithReport();
        if (JSON.parse(result.contentLoss()).count !== 0) throw new Error('변환 중 내용이 누락되었습니다.');
        const bytes = result.takeBytes();
        saved = new HwpDocument(bytes);
        if (saved.getSourceFormat() !== 'hwp' || saved.pageCount() < 1 || saved.getSectionCount() !== 1
            || saved.getParagraphCount(0) !== source.getParagraphCount(0)
            || saved.getTextFileUnicode() !== text
            || JSON.stringify(tableLayout(saved)) !== JSON.stringify(tables)) {
            throw new Error('한글 파일의 내용이나 표 구성이 달라졌습니다.');
        }
        return bytes;
    } finally {
        saved?.free();
        result?.free();
        source.free();
    }
}

export function asHwp(buildHwpx) {
    return async (...args) => {
        const hwpx = await buildHwpx(...args);
        engine ??= loadEngine().catch(error => {
            engine = undefined;
            throw error;
        });
        return convert(await engine, hwpx);
    };
}

export function hwpErrorResponse() {
    return Response.json({
        code: 'hwp_export_failed',
        message: '한글 파일을 만들지 못했습니다. 다시 시도하거나 HWPX로 저장해 주세요.',
    }, { status: 500, headers: { 'Cache-Control': 'no-store' } });
}
