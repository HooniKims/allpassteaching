import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { LessonPlanEditor } from '@/components/lesson-plan/LessonPlanEditor.jsx';
import { WorksheetStage } from '@/components/workflow/WorksheetStage.jsx';
import { AssessmentStage } from '@/components/workflow/AssessmentStage.jsx';
import { assessmentRequestFromDesign, extractAssessmentDesign } from '@/lib/assessment-design';
import { sourceHash } from '@/lib/source-hash';
import { makeGeneratedPlan } from './fixtures/lesson-plan.mjs';
import { makeAssessment, makeWorksheet } from './fixtures/workflow.mjs';

const plan = makeGeneratedPlan();
const label = '한글 파일 만들기';
const button = name => screen.getByRole('button', { name });

beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(new Blob(['mock']))));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    vi.spyOn(window, 'open').mockImplementation(() => null);
});

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

async function checkButton(name, route, suffix) {
    const count = fetch.mock.calls.length + 1;
    fireEvent.click(button(name));
    await waitFor(() => expect(HTMLAnchorElement.prototype.click).toHaveBeenCalledTimes(count));
    expect(fetch).toHaveBeenCalledTimes(count);
    expect(fetch).toHaveBeenLastCalledWith(route, expect.objectContaining({ method: 'POST' }));
    const anchor = HTMLAnchorElement.prototype.click.mock.contexts.at(-1);
    expect(anchor.download.endsWith(suffix)).toBe(true);
    expect(anchor.target).toBe('');
    expect(window.open).not.toHaveBeenCalled();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:mock');
}

test('지도안은 현재 약안·세안 탭을 따르고 기존 저장 형식 선택을 유지한다', async () => {
    render(<LessonPlanEditor plan={plan} onChange={vi.fn()}/>);
    const select = screen.getByLabelText('내보내기 형식');
    fireEvent.change(select, { target: { value: 'hwpx-simple' } });
    await checkButton(label, '/api/export/hwp?plan=detailed', '-세안.hwp');
    fireEvent.click(screen.getByRole('tab', { name: '약안 보기' }));
    await checkButton(label, '/api/export/hwp?plan=brief', '-약안.hwp');
    expect(select).toHaveValue('hwpx-simple');
    await checkButton('파일로 저장', '/api/export/hwpx?plan=brief&variant=simple', '-약안.hwpx');
});

test('학습지는 학생용과 교사용 버튼이 각자 맞는 파일을 요청한다', async () => {
    render(<WorksheetStage lessonPlan={plan} value={makeWorksheet()} onChange={vi.fn()}/>);
    await checkButton(`학생용 ${label}`, '/api/export-workflow/worksheet-student?format=hwp', '-학생용.hwp');
    await checkButton(`교사용 ${label}`, '/api/export-workflow/worksheet-teacher?format=hwp', '-교사용-답안.hwp');
});

test.each([true, false])('수행평가와 루브릭의 한글 버튼이 한 번의 요청으로 작동한다 (설계 화면 %s)', async designMode => {
    const value = { ...makeAssessment(), sourceHash: sourceHash(plan) };
    const design = { ...extractAssessmentDesign(value), sourceHash: value.sourceHash };
    render(<AssessmentStage lessonPlan={plan} value={value} design={design} request={assessmentRequestFromDesign(design)}
        onDesignChange={designMode ? vi.fn() : undefined} onRequestChange={vi.fn()} onChange={vi.fn()}/>);
    await checkButton(`루브릭 ${label}`, '/api/export-rubric/hwp', '-루브릭.hwp');
    await checkButton(`학생 안내문 ${label}`, '/api/export-workflow/assessment-cover?format=hwp', designMode ? '-학생 안내문.hwp' : '-학생-안내문.hwp');
    await checkButton(`${designMode ? '수행평가지' : '제출용 수행평가지'} ${label}`, '/api/export-workflow/assessment-sheet?format=hwp', designMode ? '-제출용 수행평가지.hwp' : '-제출용-수행평가지.hwp');
    await checkButton(`${designMode ? '안내문+평가지 전체' : '안내문과 수행평가지 전체'} ${label}`, '/api/export-workflow/assessment?format=hwp', designMode ? '-안내문과 수행평가지 전체.hwp' : '-안내문-포함-전체본.hwp');
});

test('설계가 바뀌면 기존 수행평가지는 막고 수정한 루브릭은 그대로 보낸다', async () => {
    const value = makeAssessment();
    const design = { ...extractAssessmentDesign(value), sourceHash: sourceHash(plan), assessmentName: '교사가 고친 평가명' };
    render(<AssessmentStage lessonPlan={plan} value={value} design={design} request={assessmentRequestFromDesign(design)}
        onDesignChange={vi.fn()} onRequestChange={vi.fn()} onChange={vi.fn()}/>);
    expect(button(`수행평가지 ${label}`)).toBeDisabled();
    expect(button(`학생 안내문 ${label}`)).toBeDisabled();
    await checkButton(`루브릭 ${label}`, '/api/export-rubric/hwp', '교사가 고친 평가명-루브릭.hwp');
    expect(JSON.parse(fetch.mock.calls[0][1].body).assessmentName).toBe(design.assessmentName);
});
