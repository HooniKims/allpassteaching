import { randomBytes } from 'node:crypto';
import { StrictMode } from 'react';
import { PDFDocument } from 'pdf-lib';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IndependentGrading } from '@/components/workflow/IndependentGrading.jsx';
import { createIndependentGradingDraft, prepareIndependentAssessment } from '@/lib/independent-grading.js';
import { approvedAssessmentSchema } from '@/lib/assessment-schema.js';
import { POST } from '@/app/api/grade-submission/route.js';
import { chatContent } from '@/lib/upstage/client.js';

vi.mock('@/components/workflow/PdfEvidenceViewer.jsx', () => ({ PdfEvidenceViewer: () => <div>가상 원본</div> }));
vi.mock('@/lib/upstage/client.js', () => ({ chatContent: vi.fn(), UpstageError: class extends Error {} }));

const coordinates = [{ x: .1, y: .1 }, { x: .9, y: .2 }];
const elements = ['두 기사가 제시한 주장이 다르다.', '첫 기사는 통계 자료를 근거로 들었다.'].map((text, index) => ({
    id: `p-${index}`, page: 1, text, category: 'paragraph', confidence: .98, coordinates,
}));
const extractedText = elements.map(element => element.text).join('\n');

function draftForTest() {
    const draft = createIndependentGradingDraft();
    draft.title = '기사 비교하기';
    draft.subject = '국어';
    draft.task = '두 기사에서 주장과 근거를 찾아 비교하세요.';
    draft.criteria.forEach((row, index) => {
        row.name = ['주장 비교', '근거 활용'][index];
        row.levels.forEach((level, i) => { level.description = `${row.name} 기준 ${i + 1}`; });
    });
    return draft;
}

beforeEach(() => {
    vi.stubEnv('GRADING_INTEGRITY_SECRET', randomBytes(32).toString('hex'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:anonymous-pdf');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (url, options) => {
        if (url === '/api/ocr') return Response.json({ extractedText, elements, pageCount: 1, autoScoreAllowed: true, visualAnalysisStatus: 'not_requested' });
        if (url !== '/api/grade-submission') throw new Error('테스트 외부 요청');
        return POST(new Request('http://localhost/api/grade-submission', { method: 'POST', body: options.body, headers: options.headers }));
    }));
    chatContent.mockResolvedValue(JSON.stringify({
        criteria: elements.map((element, index) => ({
            status: 'scored', criterionId: `criterion-${index + 1}`, selectedLevelId: 'level-A', score: 50,
            evidence: element.text, reason: '답안에서 해당 근거를 제시했다.', feedback: '다른 자료도 비교해 보세요.',
            confidence: .96, sourceRefs: [{ elementId: element.id, page: 1 }], teacherConfirmed: false,
        })),
        summary: '두 기사를 비교했습니다.', nextSteps: '근거를 추가해 보세요.',
    }));
});
afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.clearAllMocks();
});

test('직접 작성한 기준을 교사가 확인한 경우에만 기존 채점 요청 형식을 충족한다', () => {
    const draft = draftForTest();
    expect(prepareIndependentAssessment(draft, false).assessment).toBeUndefined();
    const { assessment } = prepareIndependentAssessment(draft, true);
    expect(approvedAssessmentSchema.parse(assessment)).toEqual(assessment);
    expect(assessment.task.goal).toBe(draft.task);
    expect(assessment.rubric.criteria[1].levels[1].description).toBe('근거 활용 기준 2');
    expect(assessment.totalPoints).toBe(100);
    draft.levelCount = 6;
    draft.criteria[0].levels[2].score = '34';
    const next = prepareIndependentAssessment(draft, true).assessment;
    expect(next.rubric.criteria[0].levels.map(level => level.score)).toEqual([50, 40, 34, 20, 10, 0]);
    expect(next.sourceHash).not.toBe(assessment.sourceHash);
});

test.each([
    ['과제 누락', draft => { draft.task = ' '; }],
    ['영역 부족', draft => { draft.criteria.pop(); }],
    ['빈 수준', draft => { draft.criteria[1].levels[2].description = ' '; }],
    ['중복 영역', draft => { draft.criteria[1].name = '주장 비교'; }],
    ['중복 설명', draft => { draft.criteria[1].levels[2].description = draft.criteria[1].levels[0].description; }],
    ['빈 점수', draft => { draft.criteria[0].levels[2].score = ''; }],
    ['같은 점수', draft => { draft.criteria[0].levels[1].score = '50'; }],
    ['점수 역전', draft => { draft.criteria[0].levels[1].score = '51'; }],
    ['음수', draft => { draft.criteria[0].levels[2].score = '-1'; }],
    ['과도한 배점', draft => { draft.criteria[0].levels[0].score = '999'; }],
])('%s 입력으로는 채점을 시작할 수 없다', (_, change) => {
    const draft = draftForTest();
    change(draft);
    expect(prepareIndependentAssessment(draft, true)).toEqual({ issue: expect.any(String) });
});

const field = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const confirmCriteria = () => screen.getByRole('checkbox', { name: /점수를 직접 확인/ });
const start = () => screen.getByRole('button', { name: '확인한 기준으로 채점 시작' });

async function openGrading(user) {
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.queryByLabelText('학생별 개별 PDF 파일')).not.toBeInTheDocument();
    const draft = draftForTest();
    field('과제명', draft.title);
    field('과제 내용', draft.task);
    draft.criteria.forEach((row, index) => {
        field(`평가영역 ${index + 1}`, row.name);
        ['A', 'B', 'C'].forEach((label, i) => field(`평가영역 ${index + 1} ${label} 수준 기준`, row.levels[i].description));
    });
    await user.click(confirmCriteria());
    field('과목 (선택)', draft.subject);
    expect(confirmCriteria()).not.toBeChecked();
    expect(start()).toBeDisabled();
    await user.click(confirmCriteria());
    await user.click(start());
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
}

async function attachAndGrade(user) {
    const file = await PDFDocument.create();
    file.addPage([300, 400]);
    await user.upload(screen.getByLabelText('학생별 개별 PDF 파일'), new File([await file.save()], '가상원본.pdf', { type: 'application/pdf' }));
    const startDraft = screen.getByRole('button', { name: 'PDF 연결하고 OCR·채점 초안 만들기' });
    expect(startDraft).toBeDisabled();
    await user.selectOptions(screen.getByLabelText('가상원본.pdf 답안 번호'), 'answer-1');
    expect(fetch).not.toHaveBeenCalled();
    await user.dblClick(startDraft);
    await waitFor(() => expect(screen.getByRole('button', { name: '답안 1 채점 승인' })).toBeDisabled(), { timeout: 3000 });
}

test('단독 채점은 가상 번호로 한 번만 요청하고 원본·근거 확인과 직접 승인까지 서버 검증을 거친다', async () => {
    const user = userEvent.setup();
    const local = vi.spyOn(window.localStorage, 'setItem');
    const session = vi.spyOn(window.sessionStorage, 'setItem');
    const view = render(<StrictMode><IndependentGrading/></StrictMode>);
    await openGrading(user);
    await attachAndGrade(user);
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['/api/ocr', '/api/grade-submission']);
    expect(fetch.mock.calls[0][1].body.get('document').name).toBe('answer.pdf');
    const request = JSON.parse(fetch.mock.calls[1][1].body);
    expect(request).toMatchObject({ studentName: '답안 1', studentId: 'answer-1', extractedText, gradingRevision: 2, originalRevision: 1, assessment: { approved: true } });
    expect(request.mode).toBeUndefined();
    expect(screen.getByText('임시 합계 100점')).toBeInTheDocument();
    await user.click(screen.getByLabelText('주장 비교 근거와 수준 확인 완료'));
    await user.click(screen.getByLabelText('근거 활용 근거와 수준 확인 완료'));
    const approve = screen.getByRole('button', { name: '답안 1 채점 승인' });
    expect(approve).toBeDisabled();
    await user.click(screen.getByLabelText('답안 1 원본 답안 확인 완료'));
    await user.click(approve);
    expect(await screen.findByText('확정 총점 100점')).toBeInTheDocument();
    expect(JSON.parse(fetch.mock.calls[2][1].body).mode).toBe('finalize');
    expect(chatContent).toHaveBeenCalledTimes(1);
    expect(local).not.toHaveBeenCalled();
    expect(session).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: '과제·루브릭 수정' }));
    expect(confirmCriteria()).not.toBeChecked();
    field('평가영역 1 A 수준 기준', '두 가지 근거를 비교한 경우');
    await user.click(confirmCriteria());
    await user.click(start());
    expect(screen.getByRole('button', { name: '답안 1 채점 승인' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '답안 1 다시 채점하기' })).toBeEnabled();
    expect(screen.queryByText(/확정 총점 100점/)).not.toBeInTheDocument();
    view.unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:anonymous-pdf');
    render(<IndependentGrading/>);
    expect(screen.getByLabelText('과제명')).toHaveValue('');
    expect(screen.queryByText('가상원본.pdf')).not.toBeInTheDocument();
});

test('AI 추천과 다른 수준을 교사가 직접 선택하면 수정한 배점으로 승인할 수 있다', async () => {
    const user = userEvent.setup();
    render(<IndependentGrading/>);
    await openGrading(user);
    await attachAndGrade(user);
    await user.selectOptions(screen.getByLabelText('주장 비교 성취 수준'), 'level-B');
    expect(screen.getByText('임시 합계 90점')).toBeInTheDocument();
    await user.click(screen.getByLabelText('주장 비교 근거와 수준 확인 완료'));
    await user.click(screen.getByLabelText('근거 활용 근거와 수준 확인 완료'));
    await user.click(screen.getByLabelText('답안 1 원본 답안 확인 완료'));
    await user.click(screen.getByRole('button', { name: '답안 1 채점 승인' }));
    expect(await screen.findByText('확정 총점 90점')).toBeInTheDocument();
    const [criterion] = JSON.parse(fetch.mock.calls.at(-1)[1].body).grading.criteria;
    expect(criterion).toMatchObject({ decisionSource: 'teacher', reviewRequired: true, selectedLevelId: 'level-B', score: 40 });
});
