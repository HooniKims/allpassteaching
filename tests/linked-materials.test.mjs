import { afterEach, expect, test, vi } from 'vitest';
import { linkedAssessmentRequest, prepareMaterials, refreshAssessmentRequest } from '@/lib/linked-materials';
import { extractAssessmentDesign } from '@/lib/assessment-design';
import { gradingMessages, repairGradingMessages } from '@/lib/workflow-prompts';
import { sourceHash } from '@/lib/source-hash';
import { makeGeneratedPlan } from './fixtures/lesson-plan.mjs';
import { makeWorksheet, makeAssessment } from './fixtures/workflow.mjs';

afterEach(() => vi.unstubAllGlobals());

test('평가지 생성에 실패해도 학습지와 수정한 설계는 남겨 두고 마지막 단계만 다시 시도한다', async () => {
    const plan = makeGeneratedPlan();
    const worksheet = makeWorksheet();
    const assessment = makeAssessment();
    const design = extractAssessmentDesign(assessment);
    const state = { assessmentRequest: { additionalRequirements: '관찰 기록을 비교한다.' } };
    const controls = { signal: new AbortController().signal, update: vi.fn() };
    const send = vi.fn()
        .mockResolvedValueOnce(Response.json({ worksheet }))
        .mockResolvedValueOnce(Response.json({ assessmentDesign: design }))
        .mockResolvedValueOnce(Response.json({ message: '일시적인 오류' }, { status: 503 }))
        .mockResolvedValueOnce(Response.json({ assessment: { ...assessment, approved: true } }));
    vi.stubGlobal('fetch', send);
    const run = () => prepareMaterials({
        plan, worksheet: state.worksheet, design: state.assessmentDesign, assessment: state.assessment,
        settings: state.assessmentRequest, apply: patch => Object.assign(state, patch),
    }, controls);
    await expect(run()).rejects.toThrow('일시적인 오류');
    expect(state.assessment).toBeUndefined();
    expect(state.worksheet.sourceHash).toBe(sourceHash(plan));
    expect(state.assessmentDesign.sourceHash).toBe(sourceHash(plan));
    const sent = JSON.parse(send.mock.calls[1][1].body).assessmentRequest.additionalRequirements;
    expect(sent).toContain(worksheet.document.sections[0].questions[0].prompt);
    expect(sent).not.toContain(worksheet.teacherKey.answers[0].answer);
    expect(state.assessmentRequest.additionalRequirements).toBe('관찰 기록을 비교한다.');
    state.assessmentDesign.task.title = '교사가 고친 수행 과제';
    await run();
    expect(JSON.parse(send.mock.calls[3][1].body)).toMatchObject({
        phase: 'student-sheet', assessmentDesign: { task: { title: '교사가 고친 수행 과제' } },
    });
    expect(state.assessment.approved).toBe(false);
    expect(state.assessment.designHash).toBe(sourceHash(extractAssessmentDesign(state.assessmentDesign)));
    await run();
    expect(send).toHaveBeenCalledTimes(4);
});

test('취소 뒤 도착한 응답은 반영하지 않는다', async () => {
    const apply = vi.fn();
    const controller = new AbortController();
    vi.stubGlobal('fetch', vi.fn(async () => {
        controller.abort();
        return Response.json({ worksheet: makeWorksheet() });
    }));
    await expect(prepareMaterials({ plan: makeGeneratedPlan(), apply }, {
        signal: controller.signal, update: vi.fn(),
    })).rejects.toMatchObject({ name: 'AbortError' });
    expect(apply).not.toHaveBeenCalled();
    expect(fetch).toHaveBeenCalledTimes(1);
});

test('수업을 바꾸면 자동으로 채운 목표와 이름은 바뀌고 교사가 고친 기준과 배점은 유지한다', () => {
    const old = makeGeneratedPlan();
    const next = makeGeneratedPlan({ title: '물의 순환', learningGoals: ['물의 이동을 설명한다.'] });
    const request = linkedAssessmentRequest(old);
    request.teacherIntent.evidenceOfSuccess = '교사가 선택한 보고서';
    request.totalPoints = 40;
    const updated = linkedAssessmentRequest(next, null, refreshAssessmentRequest(old, next, request));
    expect(updated.assessmentName).toBe('물의 순환 수행평가');
    expect(updated.teacherIntent.desiredResult).toBe(next.learningGoals[0]);
    expect(updated.teacherIntent.evidenceOfSuccess).toBe('교사가 선택한 보고서');
    expect(updated.totalPoints).toBe(40);
});

test('채점과 응답 복구 프롬프트에 명단의 학생 이름을 별도로 넣지 않는다', () => {
    const input = { assessment: makeAssessment(), extractedText: '관찰 결과', studentName: '명단의가상학생' };
    for (const messages of [gradingMessages(input), repairGradingMessages(input, {}, [])]) {
        expect(JSON.stringify(messages)).toContain('관찰 결과');
        expect(JSON.stringify(messages)).not.toContain(input.studentName);
    }
});
