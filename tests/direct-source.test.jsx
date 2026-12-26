import { test, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DirectSourceForm } from '@/components/workflow/DirectSourceForm.jsx';
import { teachingSourceSchema } from '@/lib/direct-source';
import { directStandardsFor } from '@/lib/direct-standards';
import { subjectGroupsFor } from '@/lib/subject-options';
import { recommendWorksheetFormat } from '@/lib/worksheet-formats';
import { createWorksheetFallback } from '@/lib/worksheet-fallback';
import { worksheetOutputSchema } from '@/lib/worksheet-schema';
import { createAssessmentFallback } from '@/lib/assessment-fallback';
import { assessmentRequestForLesson } from '@/lib/assessment-request';
import { assessmentDesignMessages, assessmentStudentSheetMessages } from '@/lib/assessment-prompts';
import { extractAssessmentDesign } from '@/lib/assessment-design';
import { worksheetMessages } from '@/lib/workflow-prompts';

test('모든 선택 과목에 실제 기준이 있고 중복된 교과명이나 과목 번호가 섞이지 않는다', () => {
    for (const [schoolLevel, grade] of [['elementary', '1'], ['elementary', '4'], ['elementary', '5'], ['middle', '3'], ['high', '2']]) {
        const options = subjectGroupsFor(schoolLevel, grade).flatMap(group => group.options).filter(option => option.catalogSubjects.length);
        const codes = new Set();
        for (const { value: subject } of options) {
            const standards = directStandardsFor({ schoolLevel, grade, subject });
            expect(standards.length, subject).toBeGreaterThan(0);
            for (const item of standards) {
                expect(codes.has(item.code), item.code).toBe(false);
                expect(item.text).not.toMatch(/[\ue000-\uf8ff]/);
                codes.add(item.code);
            }
        }
    }
    expect(directStandardsFor({ schoolLevel: 'high', grade: '1', subject: '공통수학1' }).every(s => s.code.startsWith('10공수1-'))).toBe(true);
    expect(directStandardsFor({ schoolLevel: 'middle', grade: '1', subject: '역사' }).every(s => s.subjectArea === '역사')).toBe(true);
    expect(directStandardsFor({ schoolLevel: 'middle', grade: '6', subject: '국어' })).toEqual([]);
    expect(directStandardsFor({ schoolLevel: 'middle', grade: '1', subject: '미적분Ⅰ' })).toEqual([]);
});

test('학습지의 수업 주제로 기준을 정렬하고 선택한 원문을 기본 목표로 사용한다', async () => {
    const user = userEvent.setup();
    const onReady = vi.fn();
    render(<DirectSourceForm process="worksheet" onReady={onReady}/>);
    const submit = screen.getByRole('button', { name: '학습지 설정하기' });
    await user.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent('수업 주제');
    await user.type(screen.getByRole('textbox', { name: '수업 주제' }), '타당한 근거를 들어 주장하는 글 쓰기');
    await user.click(submit);
    expect(screen.getByRole('alert')).toHaveTextContent('성취기준');
    const first = screen.getAllByRole('checkbox')[0];
    expect(first).toHaveAccessibleName(/9국03-03/);
    await user.click(first);
    await user.click(submit);
    const [source] = onReady.mock.calls[0];
    expect(source).not.toHaveProperty('sessions');
    expect(source.learningGoals).toEqual([source.standards[0].text]);
    expect(teachingSourceSchema.parse(source)).toEqual(source);
    const request = { questionTypes: ['descriptive'], additionalRequirements: '' };
    const format = recommendWorksheetFormat(source.instructionModel).id;
    expect(worksheetOutputSchema.safeParse(createWorksheetFallback(source, format, request)).success).toBe(true);
    expect(worksheetMessages(source, format, request).at(-1).content).toContain(source.title);
});

test('수행평가의 과목을 바꾸면 이전 선택이 해제되고 새 설정을 다시 편집할 수 있다', async () => {
    const user = userEvent.setup();
    const onReady = vi.fn();
    const view = render(<DirectSourceForm process="assessment" onReady={onReady}/>);
    await user.click(screen.getAllByRole('checkbox')[0]);
    await user.selectOptions(screen.getByRole('combobox', { name: '학교급' }), 'high');
    await user.selectOptions(screen.getByRole('combobox', { name: '과목' }), '미적분Ⅱ');
    expect(screen.getByRole('status')).toHaveTextContent('0개');
    await user.type(screen.getByRole('textbox', { name: '수업 주제' }), '수열의 수렴과 발산');
    await user.type(screen.getByRole('textbox', { name: /학습 목표/ }), '수열의 극한값을 구한다.');
    await user.type(screen.getByRole('searchbox'), '12미적Ⅱ-01-01');
    await user.click(screen.getByRole('checkbox'));
    await user.click(screen.getByRole('button', { name: '수행평가 설정하기' }));
    const [source] = onReady.mock.calls[0];
    expect(teachingSourceSchema.parse(source)).toEqual(source);
    const request = assessmentRequestForLesson(source);
    const design = extractAssessmentDesign(createAssessmentFallback(source, request));
    expect(assessmentDesignMessages(source, request).at(-1).content).toContain(source.title);
    expect(assessmentStudentSheetMessages(source, design).at(-1).content).toContain('12미적Ⅱ-01-01');
    view.unmount();
    render(<DirectSourceForm process="assessment" initialSource={source} onReady={onReady}/>);
    expect(screen.getByRole('textbox', { name: /학습 목표/ })).toHaveValue(source.learningGoals[0]);
    expect(screen.getByRole('checkbox', { name: /12미적Ⅱ-01-01/ })).toBeChecked();
    await user.click(screen.getByRole('button', { name: '12미적Ⅱ-01-01 선택 해제' }));
    expect(screen.getByRole('status')).toHaveTextContent('0개');
});

test('다른 과목·중복·변조된 기준 또는 불필요한 필드를 담은 단독 생성 요청은 거부한다', () => {
    const scope = { schoolLevel: 'middle', grade: '1', subject: '역사' };
    const { code, text } = directStandardsFor(scope)[0];
    const standard = { code, text, subject: scope.subject };
    const source = {
        ...scope, sourceKind: 'direct', title: '역사 자료 해석', learningGoals: [text], essentialQuestion: '자료를 어떻게 읽을까?',
        standards: [standard], instructionModel: { id: 'direct', name: '직접 교수', reason: '해석 방법을 시범 보인다.' },
    };
    expect(teachingSourceSchema.safeParse(source).success).toBe(true);
    for (const invalid of [
        { subject: '사회', standards: [{ ...standard, subject: '사회' }] },
        { standards: [standard, standard] }, { standards: [{ ...standard, text: '교체한 문장' }] },
        { standards: [] }, { sessions: [] }, { grade: '5' }, { sourceKind: 'other' },
        { instructionModel: { ...source.instructionModel, id: 'integrated', name: '융합수업' } },
    ]) expect(teachingSourceSchema.safeParse({ ...source, ...invalid }).success).toBe(false);
});

test('지도안 없이 선택한 기준으로 학습지와 수행평가 설계, 학생용 평가지 API를 통과한다', async () => {
    const { POST: worksheet } = await import('@/app/api/generate-worksheet/route');
    const { POST: assessment } = await import('@/app/api/generate-assessment/route');
    const scope = { schoolLevel: 'elementary', grade: '4', subject: '과학' };
    const { code, text } = directStandardsFor(scope, '소리')[0];
    const source = {
        ...scope, sourceKind: 'direct', title: '소리와 물체의 떨림', learningGoals: [text], essentialQuestion: '소리는 어떻게 날까?',
        standards: [{ code, text, subject: scope.subject }], instructionModel: { id: 'experiment', name: '실험·실습 학습', reason: '물체를 관찰한다.' },
    };
    const req = body => new Request('http://localhost/api', { method: 'POST', body: JSON.stringify({ lessonPlan: source, ...body }) });
    const generated = value => Response.json({ choices: [{ message: { content: JSON.stringify(value) } }] });
    const assessmentRequest = assessmentRequestForLesson(source);
    const generationRequest = { questionTypes: ['descriptive'], additionalRequirements: '' };
    const selectedFormatId = 'inquiry-experiment';
    const draft = createAssessmentFallback(source, assessmentRequest);
    const api = vi.fn()
        .mockResolvedValueOnce(generated(createWorksheetFallback(source, selectedFormatId, generationRequest)))
        .mockResolvedValueOnce(generated(extractAssessmentDesign(draft)))
        .mockResolvedValueOnce(generated({ studentSheet: draft.studentSheet, cover: draft.cover }));
    vi.stubGlobal('fetch', api);
    vi.stubEnv('UPSTAGE_API_KEY', 'mock');
    try {
        const rejected = await worksheet(req({ lessonPlan: { ...source, subject: '국어' }, selectedFormatId, generationRequest }));
        expect(rejected.status).toBe(400);
        expect(api).not.toHaveBeenCalled();
        const sheet = await worksheet(req({ selectedFormatId, generationRequest }));
        expect(sheet.status).toBe(200);
        expect((await sheet.json()).worksheet.standards).toEqual(source.standards);
        const design = await assessment(req({ phase: 'design', assessmentRequest }));
        expect(design.status).toBe(200);
        const { assessmentDesign } = await design.json();
        expect(assessmentDesign.task.standards).toEqual([{ code, text }]);
        const completed = await assessment(req({ phase: 'student-sheet', assessmentDesign }));
        expect(completed.status).toBe(200);
        expect((await completed.json()).assessment.rubric).toEqual(assessmentDesign.rubric);
        expect(api).toHaveBeenCalledTimes(3);
    } finally {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    }
});
