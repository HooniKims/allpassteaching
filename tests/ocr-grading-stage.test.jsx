import { StrictMode, useState } from 'react';
import { afterEach, expect, test, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PDFDocument } from 'pdf-lib';
import { OcrGradingStage } from '@/components/workflow/OcrGradingStage.jsx';
import { SubmissionReviewWorkspace } from '@/components/workflow/SubmissionReviewWorkspace.jsx';
import { SubmissionFileProvider } from '@/components/workflow/SubmissionFileProvider.jsx';
import { OperationProvider } from '@/components/workflow/OperationProvider.jsx';
import { makeAssessment } from './fixtures/workflow.mjs';
import { gradingSourceHash } from '@/lib/workflow-lineage';
import { canonicalGradingOrigin, canonicalGradingSourceRef } from '@/lib/grading-evidence';
import { reviseSubmission } from '@/lib/grading-generation';

afterEach(() => vi.restoreAllMocks());

function Harness({ initial = [], assessment = makeAssessment(), students = [] }) {
    const [submissions, setSubmissions] = useState(initial);
    return <SubmissionFileProvider><OcrGradingStage assessment={assessment} students={students} submissions={submissions} onChange={setSubmissions}/></SubmissionFileProvider>;
}

function AbaHarness({ initial, assessment }) {
    const [submissions, setSubmissions] = useState(initial);
    const reviseSummary = summary => setSubmissions(current => current.map(item => reviseSubmission(item, { grading: { ...item.grading, summary } })));
    return <SubmissionFileProvider>
        <button type="button" onClick={() => reviseSummary('잠시 바꾼 의견')}>의견 B</button>
        <button type="button" onClick={() => reviseSummary('근거를 활용했습니다.')}>의견 A 복원</button>
        <OcrGradingStage assessment={assessment} submissions={submissions} onChange={setSubmissions}/>
    </SubmissionFileProvider>;
}

function approvalReadySubmission(assessment = makeAssessment()) {
    const submission = reviewedSubmission(assessment);
    submission.grading = { ...submission.grading, criteria: submission.grading.criteria.map(criterion => ({ ...criterion, teacherConfirmed: true })) };
    submission.confirmedElementIds = ['element-1'];
    submission.originalReviewedAt = '2026-07-12T12:00:00.000Z';
    submission.reviewedOriginalRevision = submission.originalRevision;
    return submission;
}

function ReplacementHarness({ initial }) {
    const [submissions, setSubmissions] = useState(initial);
    const replaceOriginal = () => setSubmissions(current => current.map(item => reviseSubmission(item, {
        file: new File(['%PDF-new'], 'replacement.pdf', { type: 'application/pdf' }),
        originalRevision: item.originalRevision + 1,
        status: 'pending',
    })));
    return <SubmissionFileProvider>
        <button type="button" onClick={replaceOriginal}>원본 교체</button>
        <OcrGradingStage assessment={makeAssessment()} submissions={submissions} onChange={setSubmissions}/>
        <output data-testid="replacement-state">{JSON.stringify(submissions)}</output>
    </SubmissionFileProvider>;
}

function reviewedSubmission(assessment = makeAssessment()) {
    const extractedText = '관찰 근거와 기능 설명 및 수정 과정을 충분히 기록한 학생 제출 내용입니다.';
    const elements = [
        { id: 'element-1', page: 2, category: 'equation', text: '관찰 근거', confidence: 0.7, coordinates: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.3 }] },
        { id: 'element-2', page: 2, category: 'text', text: '기능 설명', confidence: 0.95, coordinates: [{ x: 0.1, y: 0.35 }, { x: 0.8, y: 0.45 }] },
        { id: 'element-3', page: 2, category: 'text', text: '수정 과정', confidence: 0.95, coordinates: [{ x: 0.1, y: 0.5 }, { x: 0.8, y: 0.6 }] },
    ];
    const grading = { criteria: [
        { status: 'scored', decisionSource: 'teacher', reviewRequired: true, criterionId: 'criterion-1', selectedLevelId: 'proficient', score: 35, evidence: '관찰 근거', reason: '관찰 특징이 수준 설명에 부합합니다.', feedback: '구체적입니다.', confidence: .7, sourceRefs: [canonicalGradingSourceRef(elements[0])], teacherConfirmed: false },
        { status: 'scored', decisionSource: 'ai', reviewRequired: false, criterionId: 'criterion-2', selectedLevelId: 'proficient', score: 35, evidence: '기능 설명', reason: '구조와 기능을 근거로 연결했습니다.', feedback: '연결했습니다.', confidence: .95, sourceRefs: [canonicalGradingSourceRef(elements[1])], teacherConfirmed: false },
        { status: 'scored', decisionSource: 'ai', reviewRequired: false, criterionId: 'criterion-3', selectedLevelId: 'proficient', score: 15, evidence: '수정 과정', reason: '수정 과정의 근거가 드러납니다.', feedback: '과정을 확인했습니다.', confidence: .95, sourceRefs: [canonicalGradingSourceRef(elements[2])], teacherConfirmed: false },
    ], provisionalTotal: 85, totalScore: null, sourceHash: '', summary: '근거를 활용했습니다.', nextSteps: '다른 기관도 설명합니다.',
    reviewOrigins: [{ criterionId: 'criterion-1', reviewRequired: true }, { criterionId: 'criterion-2', reviewRequired: false }, { criterionId: 'criterion-3', reviewRequired: false }], originToken: 'a'.repeat(64) };
    grading.reviewOrigins = grading.criteria.map(canonicalGradingOrigin);
    const submission = {
        id: 'reviewed', studentName: '김하늘', fileName: '김하늘.pdf', file: new File(['%PDF-review'], '김하늘.pdf', { type: 'application/pdf' }),
        originalAttached: true, originalReviewedAt: null, originalRevision: 1, coverPages: [1], answerPages: [2], status: 'graded',
        extractedText,
        elements,
        elementsTruncated: false, grading, approved: false,
    };
    grading.sourceHash = gradingSourceHash(assessment, extractedText, elements, grading.criteria, submission);
    submission.sourceHash = grading.sourceHash;
    return submission;
}

const requestedGradingRevision = () => JSON.parse(fetch.mock.calls.at(-1)[1].body).gradingRevision;

test('Given two extracted answers When batch grading starts Then the real provider grades both without a busy collision', async () => {
    // Given
    const assessment = makeAssessment();
    const source = reviewedSubmission(assessment);
    const initial = ['김하늘', '이바다'].map((studentName, index) => ({
        ...source, id: `batch-${index + 1}`, studentName, fileName: `${studentName}.pdf`, status: 'extracted', grading: null, sourceHash: '', approved: false,
    }));
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, options) => {
        const request = JSON.parse(options.body);
        return Response.json({ grading: source.grading, gradingRevision: request.gradingRevision + 1 });
    }));
    function BatchHarness() {
        const [submissions, setSubmissions] = useState(initial);
        return <OperationProvider><SubmissionFileProvider><OcrGradingStage assessment={assessment} submissions={submissions} onChange={setSubmissions}/></SubmissionFileProvider></OperationProvider>;
    }
    const user = userEvent.setup();
    render(<BatchHarness/>);

    // When
    await user.click(screen.getByRole('button', { name: '채점 가능한 답안 일괄 채점' }));

    // Then
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(await screen.findAllByRole('button', { name: /채점 승인/ })).toHaveLength(2);
    expect(screen.queryByText(/다른 작업이 진행 중입니다/)).not.toBeInTheDocument();
});

test('Given linked risky evidence When grading is reviewed Then source and original checks gate approval and mobile review tabs remain accessible', async () => {
    const user = userEvent.setup();
    const assessment = makeAssessment();
    const finalized = { ...reviewedSubmission(assessment).grading, totalScore: 85, approvalToken: 'b'.repeat(64), criteria: reviewedSubmission(assessment).grading.criteria.map(item => ({ ...item, teacherConfirmed: true })) };
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_, options) => Response.json({ grading: finalized, gradingRevision: JSON.parse(options.body).gradingRevision })));
    render(<StrictMode><Harness initial={[reviewedSubmission(assessment)]} assessment={assessment}/></StrictMode>);

    expect(screen.getByRole('tab', { name: '원본 답안' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'OCR 결과' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '채점 결과' })).toBeInTheDocument();
    expect(screen.getByText('수식')).toBeInTheDocument();
    expect(screen.getByText('낮은 신뢰도')).toBeInTheDocument();
    expect(screen.getByText('교사 확인 필요')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '김하늘 채점 승인' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '관찰 근거 원본에서 보기' }));
    expect(screen.getByRole('tab', { name: '원본 답안' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByRole('tab', { name: '원본 답안' })).toHaveFocus());
    await user.click(screen.getByLabelText('김하늘 element-1 근거 확인 완료'));
    await user.click(screen.getByLabelText('관찰 근거 근거와 수준 확인 완료'));
    await user.click(screen.getByLabelText('구조와 기능 설명 근거와 수준 확인 완료'));
    await user.click(screen.getByLabelText('피드백 반영과 수정 근거와 수준 확인 완료'));
    await user.click(screen.getByLabelText('김하늘 원본 답안 확인 완료'));

    expect(screen.getByRole('button', { name: '김하늘 채점 승인' })).toBeEnabled();
    await user.click(screen.getByRole('button', { name: '김하늘 채점 승인' }));
    expect(await screen.findByRole('button', { name: '승인 취소' })).toBeEnabled();
    expect(fetch).toHaveBeenCalledWith('/api/grade-submission', expect.objectContaining({ method: 'POST' }));
});

test('Given approval is in flight When grading changes Then the stale server response cannot overwrite teacher edits or approve', async () => {
    const user = userEvent.setup();
    const assessment = makeAssessment();
    let resolveFinalization;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolveFinalization = resolve; })));
    render(<Harness initial={[reviewedSubmission(assessment)]} assessment={assessment}/>);

    await user.click(screen.getByLabelText('김하늘 element-1 근거 확인 완료'));
    for (const criterionName of ['관찰 근거', '구조와 기능 설명', '피드백 반영과 수정']) await user.click(screen.getByLabelText(`${criterionName} 근거와 수준 확인 완료`));
    await user.click(screen.getByLabelText('김하늘 원본 답안 확인 완료'));
    await user.click(screen.getByRole('button', { name: '김하늘 채점 승인' }));
    await user.type(screen.getByLabelText('종합 의견'), ' 교사 수정');
    resolveFinalization(Response.json({ grading: { ...reviewedSubmission(assessment).grading, totalScore: 85, approvalToken: 'b'.repeat(64) }, gradingRevision: requestedGradingRevision() }));

    expect(await screen.findByText(/채점 내용이 변경되어 승인 결과를 적용하지 않았습니다/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '승인 취소' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('종합 의견')).toHaveValue('근거를 활용했습니다. 교사 수정');
});

test('Given approval is in flight When the submission is linked to a different student Then the stale response cannot approve it', async () => {
    const user = userEvent.setup();
    const assessment = makeAssessment();
    const students = [
        { id: 'student-1', grade: '2', className: '3', number: 1, name: '김하늘' },
        { id: 'student-2', grade: '2', className: '3', number: 2, name: '이바다' },
    ];
    const initial = { ...reviewedSubmission(assessment), studentId: 'student-1' };
    let resolveFinalization;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolveFinalization = resolve; })));
    render(<Harness initial={[initial]} assessment={assessment} students={students}/>);
    await user.click(screen.getByLabelText('김하늘 element-1 근거 확인 완료'));
    for (const criterionName of ['관찰 근거', '구조와 기능 설명', '피드백 반영과 수정']) await user.click(screen.getByLabelText(`${criterionName} 근거와 수준 확인 완료`));
    await user.click(screen.getByLabelText('김하늘 원본 답안 확인 완료'));
    await user.click(screen.getByRole('button', { name: '김하늘 채점 승인' }));

    await user.selectOptions(screen.getByLabelText('김하늘 명단 연결'), 'student-2');
    resolveFinalization(Response.json({ grading: { ...reviewedSubmission(assessment).grading, totalScore: 85, approvalToken: 'b'.repeat(64) }, gradingRevision: requestedGradingRevision() }));

    expect(await screen.findByText(/채점 내용이 변경되어 승인 결과를 적용하지 않았습니다/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '승인 취소' })).not.toBeInTheDocument();
});

test('Given regrading is in flight When the teacher edits the existing grading Then the stale response cannot overwrite the edit', async () => {
    const user = userEvent.setup();
    const previousAssessment = makeAssessment();
    const currentAssessment = { ...previousAssessment, totalPoints: previousAssessment.totalPoints + 1 };
    let resolveRegrading;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolveRegrading = resolve; })));
    render(<Harness initial={[reviewedSubmission(previousAssessment)]} assessment={currentAssessment}/>);

    await user.click(screen.getByRole('button', { name: '김하늘 다시 채점하기' }));
    await user.type(screen.getByLabelText('종합 의견'), ' 교사 수정');
    resolveRegrading(Response.json({ grading: { ...reviewedSubmission(currentAssessment).grading, summary: '서버의 오래된 재채점 결과' } }));

    expect(await screen.findByText(/채점 중 내용이 변경되어 새 결과를 적용하지 않았습니다/)).toBeInTheDocument();
    expect(screen.getByLabelText('종합 의견')).toHaveValue('근거를 활용했습니다. 교사 수정');
    expect(screen.queryByText('루브릭 채점 중…')).not.toBeInTheDocument();
});

test('Given regrading is in flight When grading changes A to B to A Then the older response is still discarded by generation', async () => {
    const user = userEvent.setup();
    const previousAssessment = makeAssessment();
    const currentAssessment = { ...previousAssessment, totalPoints: previousAssessment.totalPoints + 1 };
    const initial = { ...reviewedSubmission(previousAssessment), gradingRevision: 4 };
    let resolveRegrading;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolveRegrading = resolve; })));
    render(<AbaHarness initial={[initial]} assessment={currentAssessment}/>);

    await user.click(screen.getByRole('button', { name: '김하늘 다시 채점하기' }));
    await user.click(screen.getByRole('button', { name: '의견 B' }));
    await user.click(screen.getByRole('button', { name: '의견 A 복원' }));
    resolveRegrading(Response.json({ grading: { ...reviewedSubmission(currentAssessment).grading, summary: '오래된 서버 결과' }, gradingRevision: 5 }));

    expect(await screen.findByText(/채점 중 내용이 변경되어 새 결과를 적용하지 않았습니다/)).toBeInTheDocument();
    expect(screen.getByLabelText('종합 의견')).toHaveValue('근거를 활용했습니다.');
});

test('Given approval is in flight When grading changes A to B to A Then the older approval is still discarded by generation', async () => {
    const user = userEvent.setup();
    const assessment = makeAssessment();
    const initial = { ...approvalReadySubmission(assessment), gradingRevision: 8 };
    let resolveFinalization;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolveFinalization = resolve; })));
    render(<AbaHarness initial={[initial]} assessment={assessment}/>);

    await user.click(screen.getByRole('button', { name: '김하늘 채점 승인' }));
    await user.click(screen.getByRole('button', { name: '의견 B' }));
    await user.click(screen.getByRole('button', { name: '의견 A 복원' }));
    resolveFinalization(Response.json({ grading: { ...initial.grading, totalScore: 85, approvalToken: 'b'.repeat(64) }, gradingRevision: 8 }));

    expect(await screen.findByText(/채점 내용이 변경되어 승인 결과를 적용하지 않았습니다/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '승인 취소' })).not.toBeInTheDocument();
});

test('Given approval is in flight When the review tab unmounts Then the response cannot commit approval', async () => {
    const user = userEvent.setup();
    const assessment = makeAssessment();
    const submission = approvalReadySubmission(assessment);
    const applyApproval = vi.fn();
    let resolveFinalization;
    const onFinalize = vi.fn().mockImplementation(() => new Promise(resolve => { resolveFinalization = resolve; }));
    const view = render(<SubmissionReviewWorkspace assessment={assessment} submission={submission} studentName={submission.studentName} fileUrl="" stale={false} validGrading onFinalize={onFinalize} onPatch={() => {}} onApplyApproval={applyApproval}/>);
    await user.click(screen.getByRole('button', { name: '김하늘 채점 승인' }));

    view.unmount();
    await act(async () => resolveFinalization({ grading: { ...submission.grading, totalScore: 85, approvalToken: 'b'.repeat(64) }, gradingRevision: 0 }));

    expect(applyApproval).not.toHaveBeenCalled();
});

test('Given approved state lacks a server token When review renders Then it returns to unapproved re-finalization', async () => {
    const assessment = makeAssessment();
    const initial = approvalReadySubmission(assessment);
    initial.approved = true;
    initial.status = 'approved';
    initial.grading = { ...initial.grading, totalScore: 85 };

    render(<Harness initial={[initial]} assessment={assessment}/>);

    expect(await screen.findByRole('button', { name: '김하늘 채점 승인' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: '승인 취소' })).not.toBeInTheDocument();
    expect(screen.getByText('채점 검토 필요')).toBeInTheDocument();
});

test('Given OCR is in flight When the original PDF is replaced Then the older OCR response cannot attach to the replacement', async () => {
    const user = userEvent.setup();
    const initial = [{ id: 'replacement', studentName: '김학생', fileName: 'old.pdf', file: new File(['%PDF-old'], 'old.pdf', { type: 'application/pdf' }), originalAttached: true, originalRevision: 1, gradingRevision: 3, status: 'pending', extractedText: '' }];
    let resolveOcr;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolveOcr = resolve; })));
    render(<ReplacementHarness initial={initial}/>);

    await user.click(screen.getByRole('button', { name: '연결한 답안 PDF OCR 시작' }));
    await user.click(screen.getByRole('button', { name: '원본 교체' }));
    resolveOcr(Response.json({ extractedText: '이전 PDF에서 늦게 도착한 OCR 결과입니다.', elements: [], pageCount: 1 }));

    const state = JSON.parse(await waitFor(() => screen.getByTestId('replacement-state').textContent));
    expect(state[0]).toMatchObject({ originalRevision: 2, gradingRevision: 4, extractedText: '' });
});

test('Given a high-confidence table OCR element When review controls render Then the shared server risk rule exposes teacher confirmation', () => {
    const assessment = makeAssessment();
    const submission = reviewedSubmission(assessment);
    submission.elements[0] = { ...submission.elements[0], category: 'table', confidence: .97 };

    render(<Harness initial={[submission]} assessment={assessment}/>);

    expect(screen.getByLabelText('김하늘 element-1 근거 확인 완료')).toBeInTheDocument();
});

test('Given mobile review tabs When arrow keys are pressed Then focus and selection move without a pointer', async () => {
    const user = userEvent.setup();
    render(<Harness initial={[reviewedSubmission()]}/>);
    const originalTab = screen.getByRole('tab', { name: '원본 답안' });
    originalTab.focus();

    await user.keyboard('{ArrowRight}');

    expect(screen.getByRole('tab', { name: 'OCR 결과' })).toHaveFocus();
    expect(screen.getByRole('tab', { name: 'OCR 결과' })).toHaveAttribute('aria-selected', 'true');
});

test('Given an approved original When the rubric changes Then original review and approval are revoked', async () => {
    const assessment = makeAssessment();
    const initial = { ...reviewedSubmission(assessment), originalReviewedAt: '2026-07-12T12:00:00.000Z', confirmedElementIds: ['element-1'], approved: true };
    const { rerender } = render(<Harness initial={[initial]} assessment={assessment}/>);

    rerender(<Harness initial={[initial]} assessment={{ ...assessment, totalPoints: assessment.totalPoints + 1 }}/>);

    await waitFor(() => expect(screen.getByLabelText('김하늘 원본 답안 확인 완료')).not.toBeChecked());
    expect(screen.getByRole('button', { name: '김하늘 채점 승인' })).toBeDisabled();
    expect(screen.getByText('수정되어 교사 승인이 해제되었습니다.')).toBeInTheDocument();
});

test('Given a reviewed original When OCR text is edited Then review and approval are cleared', async () => {
    const user = userEvent.setup();
    const assessment = makeAssessment();
    const initial = { ...reviewedSubmission(assessment), originalReviewedAt: '2026-07-12T12:00:00.000Z', confirmedElementIds: ['element-1'], approved: true };
    render(<Harness initial={[initial]} assessment={assessment}/>);

    const ocr = screen.getByLabelText('OCR 추출 원문');
    await user.type(ocr, ' 수정');

    expect(screen.queryByLabelText('김하늘 원본 답안 확인 완료')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '김하늘 채점 승인' })).not.toBeInTheDocument();
    expect(screen.getByText('수정되어 교사 승인이 해제되었습니다.')).toBeInTheDocument();
});

function RosterHarness() {
    const [students, setStudents] = useState([{ id: 'student-a', grade: '2', className: '3', number: 7, name: '김학생' }]);
    const [submissions, setSubmissions] = useState([]);
    return <SubmissionFileProvider>
        <OcrGradingStage assessment={makeAssessment()} students={students} submissions={submissions} onStudentsChange={setStudents} onDeleteStudent={() => {}} onChange={setSubmissions}/>
        <output data-testid="submission-state">{JSON.stringify(submissions)}</output>
    </SubmissionFileProvider>;
}

async function validPdf(name) {
    const document = await PDFDocument.create();
    document.addPage([300, 400]);
    return new File([await document.save()], name, { type: 'application/pdf' });
}

test('replaces the old ten-file limit with the shared fifty-student limit', () => {
    render(<RosterHarness/>);

    expect(screen.getByText('최대 50개 · 각 10MB')).toBeInTheDocument();
    expect(screen.getByLabelText('학생별 개별 PDF 파일')).toHaveAttribute('multiple');
    expect(screen.getByLabelText('학생별 개별 PDF 파일')).toHaveAttribute('accept', 'application/pdf,.pdf');
});

test('같은 이름의 명단이 있어도 PDF는 자동 연결하지 않고 교사가 안정적인 학생 ID를 직접 연결한다', async () => {
    const user = userEvent.setup();
    render(<RosterHarness/>);

    await user.upload(screen.getByLabelText('학생별 개별 PDF 파일'), await validPdf('김학생.pdf'));
    expect(JSON.parse(screen.getByTestId('submission-state').textContent)).toEqual([]);

    await user.selectOptions(screen.getByRole('combobox', { name: '김학생.pdf 학생 연결' }), 'student-a');
    await user.click(screen.getByRole('button', { name: '학생별 PDF 연결하기' }));

    const after = JSON.parse(await waitFor(() => screen.getByTestId('submission-state').textContent.includes('student-a') ? screen.getByTestId('submission-state').textContent : ''));
    expect(after[0]).toMatchObject({ studentName: '김학생', studentId: 'student-a', needsStudentLink: false });
});

test('rejects more than fifty files without creating partial rows', async () => {
    const user = userEvent.setup();
    render(<RosterHarness/>);
    const selected = Array.from({ length: 51 }, (_, index) => new File(['%PDF-'], `${index + 1}번.pdf`, { type: 'application/pdf' }));
    await user.upload(screen.getByLabelText('학생별 개별 PDF 파일'), selected);

    expect(screen.getByRole('alert')).toHaveTextContent('최대 50개');
    expect(JSON.parse(screen.getByTestId('submission-state').textContent)).toEqual([]);
});

test('keeps successful OCR when another student fails', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(Response.json({ extractedText: '첫 학생 관찰 결과는 충분히 구체적으로 기록되었습니다.', ocrModel: 'document-parse', pageCount: 1 }))
        .mockResolvedValueOnce(Response.json({ message: '읽을 수 없는 PDF' }, { status: 422 })));
    const initial = [
        { id: 'a', studentName: '김학생', fileName: '김학생.pdf', file: new File(['%PDF'], '김학생.pdf', { type: 'application/pdf' }), originalAttached: true, status: 'pending', extractedText: '' },
        { id: 'b', studentName: '이학생', fileName: '이학생.pdf', file: new File(['%PDF'], '이학생.pdf', { type: 'application/pdf' }), originalAttached: true, status: 'pending', extractedText: '' },
    ];
    render(<Harness initial={initial}/>);
    await user.click(screen.getByRole('button', { name: '연결한 답안 PDF OCR 시작' }));

    expect(await screen.findByDisplayValue('첫 학생 관찰 결과는 충분히 구체적으로 기록되었습니다.')).toBeInTheDocument();
    expect(await screen.findByText('읽을 수 없는 PDF')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '이학생 OCR 다시 시도' })).toBeEnabled();
});

test.each([
    [413, 'FUNCTION_PAYLOAD_TOO_LARGE', /PDF가 너무 커서.*4MB 이하/],
    [413, '{"message":"Request Entity Too Large"}', /PDF가 너무 커서.*4MB 이하/],
    [502, '<html>Bad Gateway</html>', /잠시 후 다시 시도.*4MB 이하/],
    [200, '<html>Service unavailable</html>', /잠시 후 다시 시도.*4MB 이하/],
])('OCR 응답이 %i일 때 용량 안내와 재연결 경로를 보여 주고 재시도할 수 있다 (%s)', async (status, body, message) => {
    const user = userEvent.setup();
    const extractedText = '다시 읽은 답안에는 관찰 결과를 충분히 기록했습니다.';
    vi.stubGlobal('fetch', vi.fn()
        .mockResolvedValueOnce(new Response(body, { status }))
        .mockResolvedValueOnce(Response.json({ extractedText, ocrModel: 'document-parse', pageCount: 1 })));
    const file = new File(['%PDF-a'], '답안.pdf', { type: 'application/pdf' });
    render(<Harness initial={[{ id: 'a', studentName: '김학생', fileName: file.name, file, originalAttached: true, status: 'pending', extractedText: '' }]}/>);
    await user.click(screen.getByRole('button', { name: '연결한 답안 PDF OCR 시작' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '학생별 PDF 다시 연결하기' })).toHaveAttribute('href', '#student-pdf-upload-title');
    expect(fetch).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: '김학생 OCR 다시 시도' }));
    expect(await screen.findByDisplayValue(extractedText)).toBeInTheDocument();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: '학생별 PDF 다시 연결하기' })).not.toBeInTheDocument();
});

test('sends the approved visual-analysis requirement for every batch and retry OCR request', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => Promise.resolve(Response.json({ message: '읽을 수 없는 PDF' }, { status: 422 }))));
    const assessment = { ...makeAssessment(), approved: true, visualAnalysisRequired: true };
    const initial = [
        { id: 'a', studentName: '김학생', fileName: '김학생.pdf', file: new File(['%PDF-a'], '김학생.pdf', { type: 'application/pdf' }), originalAttached: true, status: 'pending', extractedText: '' },
        { id: 'b', studentName: '이학생', fileName: '이학생.pdf', file: new File(['%PDF-b'], '이학생.pdf', { type: 'application/pdf' }), originalAttached: true, status: 'pending', extractedText: '' },
    ];
    render(<Harness initial={initial} assessment={assessment}/>);

    await user.click(screen.getByRole('button', { name: '연결한 답안 PDF OCR 시작' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    await user.click(await screen.findByRole('button', { name: '김학생 OCR 다시 시도' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));

    expect(fetch.mock.calls.map(([, options]) => options.body.get('visualAnalysis'))).toEqual(['true', 'true', 'true']);
});

test('sends an explicit false visual-analysis requirement for nonvisual assessments', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ extractedText: '관찰 결과를 충분히 기록한 서술형 답안입니다.', ocrModel: 'document-parse', pageCount: 1 })));
    const assessment = { ...makeAssessment(), approved: true, visualAnalysisRequired: false };
    const initial = [{ id: 'a', studentName: '김학생', fileName: '김학생.pdf', file: new File(['%PDF-a'], '김학생.pdf', { type: 'application/pdf' }), originalAttached: true, status: 'pending', extractedText: '' }];
    render(<Harness initial={initial} assessment={assessment}/>);

    await user.click(screen.getByRole('button', { name: '연결한 답안 PDF OCR 시작' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));

    expect(fetch.mock.calls[0][1].body.get('visualAnalysis')).toBe('false');
});

test('discards an OCR response when the current assessment changes to a different visual mode', async () => {
    const user = userEvent.setup();
    let resolveFirst;
    vi.stubGlobal('fetch', vi.fn()
        .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
        .mockResolvedValueOnce(Response.json({ extractedText: '현재 시각 분석 설정으로 다시 추출한 답안 내용입니다.', ocrModel: 'document-parse', pageCount: 1, visualAnalysisStatus: 'enhanced_used', reviewState: 'teacher_review', autoScoreAllowed: false })));
    const initial = [{ id: 'a', studentName: '김학생', fileName: '김학생.pdf', file: new File(['%PDF-a'], '김학생.pdf', { type: 'application/pdf' }), originalAttached: true, status: 'pending', extractedText: '' }];
    const nonvisual = { ...makeAssessment(), approved: true, visualAnalysisRequired: false };
    const visual = { ...makeAssessment(), approved: true, visualAnalysisRequired: true };
    const { rerender } = render(<Harness initial={initial} assessment={nonvisual}/>);

    await user.click(screen.getByRole('button', { name: '연결한 답안 PDF OCR 시작' }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(fetch.mock.calls[0][1].body.get('visualAnalysis')).toBe('false');
    rerender(<Harness initial={initial} assessment={visual}/>);
    resolveFirst(Response.json({ extractedText: '이전 설정으로 도착한 OCR 결과는 사용하지 않습니다.', ocrModel: 'document-parse', pageCount: 1, visualAnalysisStatus: 'not_requested', reviewState: 'ready_for_rubric_review', autoScoreAllowed: true }));

    expect(await screen.findByText(/수행평가의 시각 분석 설정이 변경/)).toBeInTheDocument();
    expect(screen.queryByDisplayValue('이전 설정으로 도착한 OCR 결과는 사용하지 않습니다.')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '김학생 OCR 다시 시도' }));
    expect(await screen.findByDisplayValue('현재 시각 분석 설정으로 다시 추출한 답안 내용입니다.')).toBeInTheDocument();
    expect(fetch.mock.calls[1][1].body.get('visualAnalysis')).toBe('true');
});

test('keeps both grading results when two student requests finish in reverse order', async () => {
    const user = userEvent.setup();
    const assessment = makeAssessment();
    const base = studentName => ({ id: studentName, studentName, fileName: `${studentName}.pdf`, file: new File(['%PDF-attached'], `${studentName}.pdf`, { type: 'application/pdf' }), originalAttached: true, status: 'extracted', extractedText: `${studentName}의 관찰 기록은 뿌리에 가는 털과 물 흡수 기능을 구체적으로 설명한다.`, grading: null, approved: false });
    const grading = { criteria: [
        { criterionId: 'criterion-1', score: 35, evidence: '뿌리에 가는 털', feedback: '구체적입니다.' },
        { criterionId: 'criterion-2', score: 35, evidence: '물 흡수 기능', feedback: '연결했습니다.' },
        { criterionId: 'criterion-3', score: 15, evidence: '관찰 기록', feedback: '수정 과정의 근거를 확인했습니다.' },
    ], totalScore: 85, summary: '근거를 활용했습니다.', nextSteps: '다른 기관도 설명합니다.' };
    let resolveFirst; let resolveSecond;
    vi.stubGlobal('fetch', vi.fn()
        .mockImplementationOnce(() => new Promise(resolve => { resolveFirst = resolve; }))
        .mockImplementationOnce(() => new Promise(resolve => { resolveSecond = resolve; })));
    function ConcurrentHarness() { const [items, setItems] = useState([base('김학생'), base('이학생')]); return <SubmissionFileProvider><OcrGradingStage assessment={assessment} submissions={items} onChange={setItems}/></SubmissionFileProvider>; }
    render(<ConcurrentHarness/>);

    await user.click(screen.getByRole('button', { name: '김학생 채점하기' }));
    await user.click(screen.getByRole('button', { name: '이학생 채점하기' }));
    resolveSecond(Response.json({ grading, gradingRevision: 1 }));
    expect(await screen.findByRole('button', { name: '이학생 채점 승인' })).toBeDisabled();
    resolveFirst(Response.json({ grading, gradingRevision: 1 }));
    expect(await screen.findByRole('button', { name: '김학생 채점 승인' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '이학생 채점 승인' })).toBeDisabled();
});

test('does not restore a deleted student when an in-flight OCR request finishes', async () => {
    const user = userEvent.setup();
    let resolveOcr;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() => new Promise(resolve => { resolveOcr = resolve; })));
    const initial = [{ id: 'a', studentName: '김학생', fileName: '김학생.pdf', file: new File(['%PDF'], '김학생.pdf', { type: 'application/pdf' }), originalAttached: true, status: 'pending', extractedText: '' }];
    render(<Harness initial={initial}/>);
    await user.click(screen.getByRole('button', { name: '연결한 답안 PDF OCR 시작' }));
    await user.click(screen.getByRole('button', { name: '김학생 삭제' }));
    resolveOcr(Response.json({ extractedText: '삭제 뒤 도착한 OCR 내용은 다시 추가되면 안 됩니다.', ocrModel: 'document-parse', pageCount: 1 }));
    await waitFor(() => expect(screen.queryByDisplayValue('김학생')).not.toBeInTheDocument());
    expect(screen.queryByText('삭제 뒤 도착한 OCR 내용은 다시 추가되면 안 됩니다.')).not.toBeInTheDocument();
});

test('disables approval when a teacher score exceeds the criterion maximum', () => {
    const assessment = makeAssessment();
    const grading = { criteria: [
        { criterionId: 'criterion-1', score: 99, evidence: '관찰 근거', feedback: '피드백' },
        { criterionId: 'criterion-2', score: 1, evidence: '기능 설명', feedback: '피드백' },
        { criterionId: 'criterion-3', score: 0, evidence: '학생 제출', feedback: '피드백' },
    ], totalScore: 100, summary: '요약', nextSteps: '다음 단계' };
    const submission = { id: 's1', studentName: '김학생', fileName: '김학생.pdf', status: 'graded', extractedText: '관찰 근거와 기능 설명을 충분히 기록한 학생 제출 내용입니다.', grading, approved: false };
    submission.sourceHash = gradingSourceHash(assessment, submission.extractedText);
    render(<Harness initial={[submission]}/>);
    expect(screen.getByRole('button', { name: '김학생 채점 승인' })).toBeDisabled();
    expect(screen.getByText(/현재 루브릭 수준과 정확한 점수/)).toBeInTheDocument();
});

test.each([
    ['missing', {}],
    ['undefined', { originalAttached: undefined }],
    ['null', { originalAttached: null }],
    ['false', { originalAttached: false }],
])('Given %s original attachment state When OCR and approval controls render Then both are blocked and reconnection is required', (_label, attachment) => {
    const assessment = makeAssessment();
    const grading = { criteria: [
        { criterionId: 'criterion-1', score: 35, evidence: '관찰 근거', feedback: '구체적입니다.' },
        { criterionId: 'criterion-2', score: 35, evidence: '기능 설명', feedback: '연결했습니다.' },
        { criterionId: 'criterion-3', score: 15, evidence: '수정 과정', feedback: '과정을 확인했습니다.' },
    ], totalScore: 85, summary: '근거를 활용했습니다.', nextSteps: '다른 기관도 설명합니다.' };
    const submission = {
        id: `attachment-${_label}`,
        studentName: '김학생',
        fileName: '김학생.pdf',
        file: new File(['%PDF-legacy'], '김학생.pdf', { type: 'application/pdf' }),
        status: 'graded',
        extractedText: '관찰 근거와 기능 설명 및 수정 과정을 충분히 기록한 학생 제출 내용입니다.',
        grading,
        approved: false,
        ...attachment,
    };
    submission.sourceHash = gradingSourceHash(assessment, submission.extractedText);

    render(<Harness initial={[submission]}/>);

    expect(screen.queryByRole('button', { name: '연결한 답안 PDF OCR 시작' })).not.toBeInTheDocument();
    expect(screen.getByText('원본 PDF 다시 연결')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '원본 PDF 다시 연결하기' })).toHaveAttribute('href', '#student-pdf-upload-title');
    expect(screen.getByRole('button', { name: '김학생 채점 승인' })).toBeDisabled();
});

test('원본 근거를 기다리는 직접 채점 초안은 일괄 재채점 대상에서 제외하고 승인 전에 교사가 직접 처리한다', () => {
    const assessment = { ...makeAssessment(), sourceHash: 'lesson-source', approved: true };
    const item = reviewedSubmission(assessment);
    const criteria = item.grading.criteria.map(({ criterionId }) => ({
        criterionId, status: 'teacher_review', selectedLevelId: null, score: null, confidence: 0,
        teacherConfirmed: false, reviewRequired: true, sourceRefs: [], evidence: '원본에서 확인한 문장으로 바꿔 주세요.',
        reviewReason: '원본에서 실제 수행 근거를 골라 직접 채점해 주세요.',
    }));
    item.sourceHash = gradingSourceHash(assessment, item.extractedText, item.elements, criteria, item);
    item.grading = { ...item.grading, criteria, provisionalTotal: 0, reviewOrigins: criteria.map(canonicalGradingOrigin), sourceHash: item.sourceHash };
    const view = render(<Harness initial={[item]} assessment={assessment}/>);
    expect(screen.getByText('직접 채점 필요')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /다시 채점하기|일괄 채점/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '김하늘 채점 승인' })).toBeDisabled();
    const changed = { ...assessment, assessmentName: '바뀐 수행평가' };
    view.rerender(<Harness initial={[item]} assessment={changed}/>);
    expect(screen.getByRole('button', { name: '김하늘 다시 채점하기' })).toBeInTheDocument();
});
