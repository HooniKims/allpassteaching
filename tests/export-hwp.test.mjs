// @vitest-environment node
import { afterEach, expect, test, vi } from 'vitest';
import { DocumentExport, HwpDocument } from '@rhwp/core';
import { POST as lessonPost } from '@/app/api/export/[format]/route';
import { POST as workflowPost } from '@/app/api/export-workflow/[kind]/route';
import { POST as rubricPost } from '@/app/api/export-rubric/[format]/route';
import { makeGeneratedPlan } from './fixtures/lesson-plan.mjs';
import { makeWorksheet, makeAssessment } from './fixtures/workflow.mjs';

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

function post(route, path, params, value) {
    return route(new Request(`http://localhost/api/${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
    }), { params: Promise.resolve(params) });
}

const lesson = (value, plan) => post(lessonPost, `export/hwp?plan=${plan}`, { format: 'hwp' }, value);
const workflow = (value, kind) => post(workflowPost, `export-workflow/${kind}?format=hwp`, { kind }, value);
const rubric = value => post(rubricPost, 'export-rubric/hwp', { format: 'hwp' }, value);

async function inspect(response) {
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/x-hwp');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.get('content-disposition')).toMatch(/^attachment; .*\.hwp"?$/);
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(bytes.subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
    expect(bytes.includes('HWP Document File')).toBe(true);
    const document = new HwpDocument(bytes);
    try {
        expect(document.getSourceFormat()).toBe('hwp');
        expect(document.pageCount()).toBeGreaterThan(0);
        expect(document.getSectionCount()).toBe(1);
        const tables = JSON.parse(document.getObjects()).filter(item => item.kind === 'table').map(({ para, controlIndex }) => {
            const { rowCount, colCount, cellCount } = JSON.parse(document.getTableDimensions(0, para, controlIndex));
            const cells = Array.from({ length: cellCount }, (_, cell) => document.getTextInCell(0, para, controlIndex, cell, 0, 0, 10000));
            return { rowCount, colCount, cells };
        });
        expect(tables.length).toBeGreaterThan(0);
        return { text: JSON.parse(document.getTextFileUnicode()), tables };
    } finally {
        document.free();
    }
}

test('약안과 세안을 동시에 만들어도 각 편집본과 7열 과정 표가 보존되고 외부 요청이 없다', async () => {
    vi.stubGlobal('fetch', vi.fn(() => { throw new Error('외부 호출'); }));
    const plan = makeGeneratedPlan({ title: '관찰 🌱 <뿌리> & 잎' });
    const [brief, detailed] = await Promise.all([
        lesson(plan, 'brief').then(inspect),
        lesson(makeGeneratedPlan(), 'detailed').then(inspect),
    ]);
    expect(fetch).not.toHaveBeenCalled();
    expect(brief.text).toContain(plan.title);
    expect(brief.text).not.toContain(plan.detailedPlan.unitOverview);
    expect(detailed.text).not.toContain(plan.title);
    expect(detailed.text).toContain(plan.detailedPlan.unitOverview);
    for (const result of [brief, detailed]) {
        expect(result.text).toContain(plan.reflectionPrompt);
        expect(result.tables.find(table => table.colCount === 7).cells.slice(0, 4)).toEqual(['단계', '학습 요소', '교사 활동', '학생 활동']);
    }
});

test.each(['worksheet-student', 'worksheet-teacher', 'worksheet'])('%s 학습지의 답안 포함 여부와 응답 칸을 확인한다', async kind => {
    const value = makeWorksheet();
    const { text, tables } = await inspect(await workflow(value, kind));
    expect(text).toContain(value.document.sections[0].questions[0].prompt);
    expect(tables.some(table => table.colCount === 1 && table.rowCount === 6)).toBe(true);
    for (const { answer } of value.teacherKey.answers) expect(text.includes(answer)).toBe(kind !== 'worksheet-student');
});

test.each(['assessment-cover', 'assessment-sheet', 'assessment'])('%s의 표지와 문항을 분리하고 채점 참고는 제외한다', async kind => {
    const value = makeAssessment();
    const { text } = await inspect(await workflow(value, kind));
    expect(text.includes(value.cover.title)).toBe(kind !== 'assessment-sheet');
    expect(text.includes(value.studentSheet.document.title)).toBe(kind !== 'assessment-cover');
    for (const { answer } of value.studentSheet.teacherKey.answers) expect(text).not.toContain(answer);
    if (kind === 'assessment') expect(text).toContain('점수형 분석적 루브릭 · 총 100점');
});

test('긴 평가 기준이 포함된 안내문은 여러 쪽에 저장하고 문항만 받을 때는 표지를 검사하지 않는다', async () => {
    const value = makeAssessment();
    for (const criterion of value.rubric.criteria) for (const level of criterion.levels) {
        level.description += '관찰한 식물의 구조와 기능을 여러 근거를 들어 구체적으로 설명한다. '.repeat(9) + '마지막 설명';
    }
    const overflow = await post(workflowPost, 'export-workflow/assessment-cover?format=pdf', { kind: 'assessment-cover' }, value);
    expect(overflow.status).toBe(422);
    expect((await overflow.json()).message).toContain('HWP');
    for (const kind of ['assessment-cover', 'assessment-sheet', 'assessment']) {
        const { text } = await inspect(await workflow(value, kind));
        expect(text.includes('마지막 설명')).toBe(kind !== 'assessment-sheet');
        expect(text.includes(value.studentSheet.document.title)).toBe(kind !== 'assessment-cover');
    }
});

test('루브릭의 성취수준, 점수와 교사가 고친 설명이 실제 표 셀에 들어간다', async () => {
    const value = makeAssessment();
    value.rubric.criteria[0].levels[0].description = '관찰한 기관을 근거로 설명함';
    const { tables } = await inspect(await rubric(value));
    const table = tables.at(-1);
    expect(table.rowCount).toBe(value.rubric.criteria.length + 1);
    expect(table.colCount).toBe(value.rubric.levels.length + 1);
    expect(table.cells.slice(1, 5)).toEqual(value.rubric.levels.map(level => level.label));
    expect(table.cells[6]).toBe('40점\n관찰한 기관을 근거로 설명함');
});

test('형식 검증과 표지 사용 조건을 거친 요청만 HWP로 변환한다', async () => {
    const convert = vi.spyOn(HwpDocument.prototype, 'exportHwpWithReport');
    expect((await lesson({}, 'brief')).status).toBe(400);
    expect((await rubric({})).status).toBe(400);
    expect((await workflow({ ...makeAssessment(), includeStudentCover: false }, 'assessment-cover')).status).toBe(409);
    expect(convert).not.toHaveBeenCalled();
});

test('코어가 내용 손실을 보고하거나 다시 읽은 표 구조가 다르면 파일을 반환하지 않는다', async () => {
    vi.spyOn(DocumentExport.prototype, 'contentLoss').mockReturnValueOnce('{"count":1}');
    expect((await rubric(makeAssessment())).status).toBe(500);
    const dimensions = HwpDocument.prototype.getTableDimensions;
    vi.spyOn(HwpDocument.prototype, 'getTableDimensions').mockImplementation(function (...args) {
        return this.getSourceFormat() === 'hwp' ? '{"rowCount":0}' : dimensions.apply(this, args);
    });
    const response = await workflow(makeWorksheet(), 'worksheet-student');
    expect(response.status).toBe(500);
    expect(response.headers.has('content-disposition')).toBe(false);
    expect((await response.json()).code).toBe('hwp_export_failed');
});

test('변환 오류가 나면 문서 내용을 노출하지 않고 HWPX 저장 경로를 안내한다', async () => {
    vi.spyOn(HwpDocument.prototype, 'exportHwpWithReport').mockImplementationOnce(() => { throw new Error('문서 내부 정보'); });
    const response = await lesson(makeGeneratedPlan(), 'brief');
    expect(response.status).toBe(500);
    const error = await response.json();
    expect(error.code).toBe('hwp_export_failed');
    expect(error.message).toContain('HWPX');
    expect(error.message).not.toContain('문서 내부 정보');
    const hwpx = await post(lessonPost, 'export/hwpx', { format: 'hwpx' }, makeGeneratedPlan());
    expect(hwpx.headers.get('content-type')).toBe('application/hwp+zip');
    expect(Buffer.from(await hwpx.arrayBuffer()).subarray(0, 4).toString('hex')).toBe('504b0304');
});
