import { StrictMode, useState } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { OcrGradingStage } from '@/components/workflow/OcrGradingStage.jsx';
import { SubmissionFileProvider } from '@/components/workflow/SubmissionFileProvider.jsx';
import { OperationProvider, useOperation } from '@/components/workflow/OperationProvider.jsx';
import { draftReviewReason, ocrResultPatch } from '@/lib/grading-draft.js';
import { canonicalGradingOrigin, canonicalGradingSourceRef } from '@/lib/grading-evidence.js';
import { gradingSourceHash } from '@/lib/workflow-lineage.js';
import { reviseSubmission } from '@/lib/grading-generation.js';
import { makeAssessment } from './fixtures/workflow.mjs';

const assessment = { ...makeAssessment(), approved: true, sourceHash: 'lesson-source' };
const elements = ['잎의 앞뒤를 관찰했다.', '잎맥의 모양과 기능을 설명했다.', '설명에서 수정한 부분을 표시했다.'].map((text, index) => ({
    id: `element-${index}`, text, page: 1, category: 'paragraph', confidence: .98,
    coordinates: [{ x: .1, y: .1 }, { x: .9, y: .2 }],
}));
const ocr = { extractedText: elements.map(item => item.text).join('\n'), elements, pageCount: 1, autoScoreAllowed: true, visualAnalysisStatus: 'not_requested' };
const pending = id => ({
    id, studentName: `가상 ${id}`, studentId: `s-${id}`, needsStudentLink: false, status: 'pending', originalAttached: true,
    originalRevision: 1, gradingRevision: 4, fileName: `${id}.pdf`, file: new File(['%PDF-'], `${id}.pdf`, { type: 'application/pdf' }),
    extractedText: '', grading: null, approved: false,
});
const resultFor = input => {
    const criteria = input.assessment.rubric.criteria.map((item, index) => ({
        criterionId: item.id, selectedLevelId: item.levels[0].levelId, score: item.levels[0].score,
        status: 'scored', teacherConfirmed: false, decisionSource: 'ai', reviewRequired: false, confidence: .96,
        evidence: elements[index].text, sourceRefs: [canonicalGradingSourceRef(elements[index])], reason: '해당 기준에 맞습니다.', feedback: '내용을 보완해 보세요.',
    }));
    const gradingRevision = input.gradingRevision + 1;
    return { gradingRevision, grading: {
        criteria, provisionalTotal: 100, totalScore: null, summary: '관찰 결과가 드러납니다.', nextSteps: '다른 기관도 관찰합니다.',
        sourceHash: gradingSourceHash(input.assessment, input.extractedText, input.elements, criteria, input),
        originToken: 'a'.repeat(64), reviewOrigins: criteria.map(canonicalGradingOrigin), originRevision: gradingRevision,
    } };
};

function Harness({ initial = [], value = assessment, temporary, independent }) {
    const { cancelActive } = useOperation();
    const [submissions, setSubmissions] = useState(initial);
    const replace = () => setSubmissions(rows => rows.map(row => reviseSubmission(row, { originalRevision: row.originalRevision + 1, status: 'pending' })));
    return <SubmissionFileProvider>
        <button onClick={cancelActive}>테스트 취소</button>
        <button onClick={replace}>테스트 교체</button>
        <OcrGradingStage assessment={value} submissions={submissions} onChange={setSubmissions} temporary={temporary} independent={independent}/>
        <output data-testid="state">{JSON.stringify(submissions)}</output>
    </SubmissionFileProvider>;
}
const state = () => JSON.parse(screen.getByTestId('state').textContent);
const stage = props => <StrictMode><OperationProvider><Harness {...props}/></OperationProvider></StrictMode>;
const start = () => screen.getByRole('button', { name: /OCR·채점 초안 한 번에 만들기/ });
const gradingRequests = () => fetch.mock.calls.filter(([path]) => path === '/api/grade-submission').map(([, request]) => JSON.parse(request.body));
const ocrRequests = () => fetch.mock.calls.filter(([path]) => path === '/api/ocr');
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

test('이어 만든 수업, 따로 만든 평가, 직접 입력한 기준의 보관 안내를 구분한다', () => {
    const view = render(stage({}));
    expect(screen.getByText(/이 브라우저에 저장됩니다/)).toBeInTheDocument();
    view.rerender(stage({ temporary: true }));
    expect(screen.getByText('원본 PDF와 학생 명단, OCR·채점·세특은 새로고침하거나 브라우저 탭을 닫으면 사라집니다.')).toBeInTheDocument();
    expect(screen.queryByText(/이 브라우저에 저장됩니다/)).not.toBeInTheDocument();
    view.rerender(stage({ temporary: true, independent: true }));
    expect(screen.getByText(/브라우저 저장소에 남기지 않습니다/)).toBeInTheDocument();
    expect(screen.queryByText(/새로고침하거나 브라우저 탭/)).not.toBeInTheDocument();
});

test('미확인 평가나 재생성이 필요한 평가에서는 OCR·채점 연계가 열리지 않는다', () => {
    const initial = [pending('a')];
    const view = render(stage({ initial, value: { ...assessment, approved: false } }));
    expect(screen.queryByRole('button', { name: /OCR·채점 초안/ })).not.toBeInTheDocument();
    view.rerender(stage({ initial, value: { ...assessment, requiresAssessmentRegeneration: true } }));
    expect(screen.queryByRole('button', { name: /OCR·채점 초안/ })).not.toBeInTheDocument();
    view.rerender(stage({ initial, value: { ...assessment, totalPoints: 10 } }));
    expect(screen.queryByRole('button', { name: /OCR·채점 초안/ })).not.toBeInTheDocument();
});

test('부분 실패 시 완료한 초안을 보존하고 실패한 단계만 재시도한다', async () => {
    const user = userEvent.setup();
    let attempt = 0;
    let reads = 0;
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        if (url === '/api/ocr') return ++reads === 2 ? Response.json({ message: 'OCR 오류' }, { status: 422 }) : Response.json(ocr);
        const input = JSON.parse(options.body);
        if (input.submissionId === 'a' && ++attempt === 1) return Response.json({ message: '채점 오류' }, { status: 503 });
        return Response.json(resultFor(input));
    }));
    const existing = { ...pending('d'), ...ocr, status: 'graded' };
    const saved = resultFor({ ...existing, assessment });
    existing.grading = saved.grading;
    existing.sourceHash = saved.grading.sourceHash;
    render(stage({ initial: [pending('a'), pending('b'), pending('c'), existing, { ...pending('e'), originalAttached: false }] }));
    expect(start()).toHaveTextContent('3명');
    await user.dblClick(start());
    expect(state().map(row => row.status)).toEqual(['grade_error', 'ocr_error', 'graded', 'graded', 'pending']);
    const retry = await screen.findByRole('button', { name: '실패 2명만 다시 시도' });
    expect(state()[0].extractedText).toBe(ocr.extractedText);
    expect(ocrRequests()).toHaveLength(3);
    expect(gradingRequests()).toHaveLength(2);
    await user.click(retry);
    await waitFor(() => expect(state().slice(0, 4).every(row => row.status === 'graded')).toBe(true));
    expect(ocrRequests()).toHaveLength(4);
    expect(gradingRequests().map(row => row.submissionId).sort()).toEqual(['a', 'a', 'b', 'c']);
    expect(gradingRequests().every(row => row.gradingRevision === 5 && !row.mode)).toBe(true);
    expect(state().slice(0, 3).every(row => !row.approved && row.gradingRevision === 6 && row.grading.totalScore === null)).toBe(true);
    expect(state()[3].gradingRevision).toBe(4);
    expect(screen.queryByRole('button', { name: /OCR·채점 초안 한 번에 만들기/ })).not.toBeInTheDocument();
});

test('시각 자료와 낮은 신뢰도는 자동 요청에서 빼고 교사에게 원문을 보여준다', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...ocr, visualAnalysisStatus: 'enhanced_failed', autoScoreAllowed: false, requiresVisualReview: true })));
    render(stage({ initial: [pending('a')], value: { ...assessment, visualAnalysisRequired: true } }));
    await user.click(start());
    expect(await screen.findByLabelText('OCR 추출 원문')).toHaveValue(ocr.extractedText);
    expect(screen.getByText('교사 확인 필요')).toBeInTheDocument();
    expect(ocrRequests()[0][1].body.get('visualAnalysis')).toBe('true');
    expect(gradingRequests()).toHaveLength(0);
    expect(screen.getByRole('button', { name: '가상 a 채점하기' })).toBeEnabled();
    expect(state()[0]).toMatchObject({ status: 'extracted', approved: false, grading: null, autoScoreAllowed: false });
});

test.each([
    { elements: [] }, { elements: [elements[0], elements[0]] }, { extractedText: '짧은 답안' }, { reviewState: 'teacher_review' },
    { elementsTruncated: true }, { autoScoreAllowed: false }, { requiresVisualReview: true },
    { elements: [{ ...elements[0], category: 'equation' }] }, { elements: [{ ...elements[0], category: 'table' }] },
    { elements: [{ ...elements[0], confidence: .7 }] }, { elements: [{ ...elements[0], coordinates: [] }] },
])('OCR 위험 신호 %j는 자동 채점에서 제외한다', patch => {
    expect(draftReviewReason({ ...ocr, ...patch }, false)).toBeTruthy();
});

test('읽기 응답은 학생 연결·원본·승인 상태를 덮어쓸 수 없다', () => {
    const patch = ocrResultPatch({ ...ocr, id: 'b', studentId: 's-b', approved: true, grading: {}, originalRevision: 100 });
    const next = reviseSubmission(pending('a'), patch);
    expect(next).toMatchObject({ id: 'a', studentId: 's-a', approved: false, grading: null, originalRevision: 1, gradingRevision: 5 });
    expect(() => ocrResultPatch({})).toThrow(/OCR 원문/);
});

test.each(['교체', '삭제', '취소', '평가 변경', '화면 이동'])('OCR 처리 중 %s 후 도착한 응답은 채점으로 보내지 않는다', async action => {
    let complete;
    vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => { complete = resolve; })));
    const initial = [pending('a')];
    const view = render(stage({ initial }));
    fireEvent.click(start());
    expect(ocrRequests()).toHaveLength(1);
    if (action === '화면 이동') view.unmount();
    else if (action === '평가 변경') view.rerender(stage({ initial, value: { ...assessment, assessmentName: '새 과제' } }));
    else fireEvent.click(screen.getByRole('button', { name: action === '삭제' ? '가상 a 삭제' : '테스트 ' + action }));
    await act(async () => complete(Response.json(ocr)));
    expect(gradingRequests()).toHaveLength(0);
    if (action !== '화면 이동') expect(state().some(row => row.extractedText || row.grading)).toBe(false);
    if (action === '취소') expect(screen.getByRole('button', { name: /OCR 다시 시도/ })).toBeEnabled();
});

test('채점 중 수정한 원문은 늦게 도착한 초안으로 덮어쓰지 않는다', async () => {
    let complete;
    vi.stubGlobal('fetch', vi.fn(url => url === '/api/ocr' ? Promise.resolve(Response.json(ocr)) : new Promise(resolve => { complete = resolve; })));
    render(stage({ initial: [pending('a')] }));
    fireEvent.click(start());
    const field = await screen.findByLabelText('OCR 추출 원문');
    fireEvent.change(field, { target: { value: '교사가 직접 수정한 답안의 내용은 그대로 남아야 합니다.' } });
    await act(async () => complete(Response.json(resultFor(gradingRequests()[0]))));
    expect(state()[0]).toMatchObject({ status: 'extracted', grading: null, extractedText: '교사가 직접 수정한 답안의 내용은 그대로 남아야 합니다.' });
});

test('연계 채점은 동시에 두 명까지만 처리하며 최신 답안과 다른 초안은 승인 목록에 넣지 않는다', async () => {
    const finish = [];
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        if (url === '/api/ocr') return Response.json(ocr);
        const input = JSON.parse(options.body);
        const draft = resultFor(input);
        if (input.submissionId === 'a') draft.grading.sourceHash = '다른 답안';
        if (input.submissionId === 'b') draft.grading.totalScore = 100;
        return new Promise(resolve => finish.push(() => resolve(Response.json(draft))));
    }));
    render(stage({ initial: ['a', 'b', 'c'].map(pending) }));
    fireEvent.click(start());
    await waitFor(() => expect(finish).toHaveLength(2));
    expect(ocrRequests()).toHaveLength(2);
    await act(async () => finish[1]());
    await waitFor(() => expect(finish).toHaveLength(3));
    await act(async () => { finish[2](); finish[0](); });
    expect(state().map(item => item.status)).toEqual(['grade_error', 'grade_error', 'graded']);
    expect(state()[0].grading).toBeNull();
    expect(state()[1].grading).toBeNull();
    expect(state()[2].grading.totalScore).toBeNull();
});

test('채점을 취소한 뒤 도착한 초안은 폐기하고 원문부터 다시 채점할 수 있다', async () => {
    let finish;
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        if (url === '/api/ocr') return Response.json(ocr);
        return new Promise(resolve => { finish = () => resolve(Response.json(resultFor(JSON.parse(options.body)))); });
    }));
    render(stage({ initial: [pending('a')] }));
    fireEvent.click(start());
    await screen.findByText('루브릭 채점 중…');
    fireEvent.click(screen.getByRole('button', { name: '테스트 취소' }));
    await act(async () => finish());
    expect(state()[0]).toMatchObject({ status: 'grade_error', grading: null, extractedText: ocr.extractedText });
    expect(screen.getByRole('button', { name: '가상 a 다시 채점하기' })).toBeEnabled();
});

test('근거가 없는 OCR은 다시 읽은 뒤에만 채점할 수 있다', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(Response.json({ ...ocr, elements: [] })).mockResolvedValueOnce(Response.json(ocr)));
    render(stage({ initial: [pending('a')] }));
    fireEvent.click(start());
    const retry = await screen.findByRole('button', { name: '가상 a OCR 다시 시도' });
    expect(screen.queryByRole('button', { name: '가상 a 채점하기' })).not.toBeInTheDocument();
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: '가상 a 채점하기' })).toBeEnabled();
    expect(ocrRequests()).toHaveLength(2);
    expect(gradingRequests()).toHaveLength(0);
});
