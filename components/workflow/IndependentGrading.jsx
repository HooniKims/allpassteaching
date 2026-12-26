'use client';
import { useMemo, useRef, useState } from 'react';
import { createIndependentCriterion, createIndependentGradingDraft, LEVEL_LABELS, prepareIndependentAssessment } from '@/lib/independent-grading.js';
import { MAX_SUBMISSION_FILES } from '@/lib/pdf/student-packets.js';
import { reviseSubmission } from '@/lib/grading-generation.js';
import { OcrGradingStage } from './OcrGradingStage.jsx';
import { SubmissionFileProvider } from './SubmissionFileProvider.jsx';
import { OperationProvider, useOperation } from './OperationProvider.jsx';
import styles from './IndependentGrading.module.css';

const examples = [
    ['두 글의 주장을 정확히 비교했다.', '두 글의 주장을 각각 정리했다.', '한 글의 주장만 적었다.'],
    ['두 글에서 근거를 찾아 비교했다.', '한 글에서 근거를 제시했다.', '근거 없이 의견을 적었다.'],
];

function RubricForm({ draft, setDraft, onApprove, hasSubmissions }) {
    const [confirmed, setConfirmed] = useState(false);
    const [error, setError] = useState('');
    const levels = LEVEL_LABELS.slice(0, draft.levelCount);
    const total = draft.criteria.reduce((sum, row) => sum + Number(row.levels[0].score), 0);
    const change = patch => {
        setDraft({ ...draft, ...patch });
        setConfirmed(false);
        setError('');
    };
    const changeRow = (index, patch) => change({ criteria: draft.criteria.map((row, i) => i === index ? { ...row, ...patch } : row) });
    const submit = event => {
        event.preventDefault();
        const result = prepareIndependentAssessment(draft, confirmed);
        if (result.issue) { setError(result.issue); return; }
        onApprove(result.assessment);
    };

    return <form className={styles.sheet} autoComplete="off" onSubmit={submit} noValidate>
        <div className={styles.task}>
            <label>과제명<input required maxLength={200} placeholder="예) 두 기사의 주장 비교하기" value={draft.title} onChange={event => change({ title: event.target.value })}/></label>
            <label>과목 (선택)<input maxLength={60} placeholder="예) 국어" value={draft.subject} onChange={event => change({ subject: event.target.value })}/></label>
        </div>
        <label>과제 내용<textarea required rows={3} maxLength={3000} placeholder="학생에게 안내한 과제와 제출 조건을 붙여 넣으세요." value={draft.task} onChange={event => change({ task: event.target.value })}/></label>
        <label className={styles.check}><input type="checkbox" checked={draft.visualAnalysisRequired} onChange={event => change({ visualAnalysisRequired: event.target.checked })}/>수식·그림·도표가 있는 답안이라 시각 분석이 필요합니다.</label>
        <div className={styles.heading}>
            <div><h2>루브릭 직접 입력</h2><p>영역마다 A부터 높은 점수 순으로 적어 주세요. 각 영역의 최고점을 더해 만점을 계산합니다.</p></div>
            <label>성취 수준 수<select value={draft.levelCount} onChange={event => change({ levelCount: Number(event.target.value) })}>
                {[2, 3, 4, 5, 6].map(count => <option key={count} value={count}>{count}수준</option>)}
            </select></label>
        </div>
        {draft.criteria.map((row, index) => <fieldset key={index} className={styles.row}>
            <legend className="sr-only">평가영역 {index + 1}</legend>
            <div>
                <label>평가영역 {index + 1}<input required maxLength={120} placeholder={['예) 주장 비교', '예) 근거 활용'][index] ?? '영역 이름'} value={row.name} onChange={event => changeRow(index, { name: event.target.value })}/></label>
                {draft.criteria.length > 2 && <button type="button" className="text-button" aria-label={`평가영역 ${index + 1} 삭제`} onClick={() => change({ criteria: draft.criteria.filter((_, i) => i !== index) })}>영역 삭제</button>}
            </div>
            <div className={styles.levels} style={{ '--level-count': levels.length }}>
                {levels.map((label, i) => {
                    const update = patch => changeRow(index, { levels: row.levels.map((level, j) => j === i ? { ...level, ...patch } : level) });
                    return <div key={label}>
                        <label className={styles.score}>{label} 수준<input required type="number" inputMode="numeric" min="0" max="1000" aria-label={`평가영역 ${index + 1} ${label} 수준 점수`} value={row.levels[i].score} onChange={event => update({ score: event.target.value })}/>점</label>
                        <textarea required rows={3} maxLength={1000} aria-label={`평가영역 ${index + 1} ${label} 수준 기준`} placeholder={examples[index]?.[i] ?? '이 수준의 판단 기준'} value={row.levels[i].description} onChange={event => update({ description: event.target.value })}/>
                    </div>;
                })}
            </div>
        </fieldset>)}
        <div className={styles.actions}>
            <button type="button" className="secondary-button" disabled={draft.criteria.length >= 15} onClick={() => change({ criteria: [...draft.criteria, createIndependentCriterion()] })}>평가영역 추가</button>
            <strong>{draft.criteria.length}개 영역 · 총 {total}점</strong>
        </div>
        {hasSubmissions && <p className="field-help">기준을 바꾸면 기존 승인이 해제됩니다. 시각 분석 설정을 바꾸면 PDF를 다시 읽어야 합니다.</p>}
        {error && <p role="alert" className="form-alert">{error}</p>}
        <div className={styles.confirm}>
            <label className={styles.check}><input type="checkbox" checked={confirmed} onChange={event => { setConfirmed(event.target.checked); setError(''); }}/>과제와 수준별 채점 기준, 점수를 직접 확인했습니다.</label>
            <button type="submit" disabled={!confirmed}>확인한 기준으로 채점 시작</button>
        </div>
    </form>;
}

function IndependentSession({ onClear }) {
    const { active } = useOperation();
    const [draft, setDraft] = useState(createIndependentGradingDraft);
    const [assessment, setAssessment] = useState(null);
    const [editing, setEditing] = useState(true);
    const [submissions, setSubmissions] = useState([]);
    const [count, setCount] = useState(1);
    const heading = useRef(null);
    const students = useMemo(() => Array.from({ length: count }, (_, i) => ({ id: `answer-${i + 1}`, name: `답안 ${i + 1}` })), [count]);
    const minimumCount = Math.max(1, ...submissions.map(item => students.findIndex(student => student.id === item.studentId) + 1));
    const showEditor = editing => {
        setEditing(editing);
        heading.current?.focus();
    };
    const approve = next => {
        if (assessment && next.sourceHash !== assessment.sourceHash) {
            const reread = next.visualAnalysisRequired !== assessment.visualAnalysisRequired;
            setSubmissions(current => current.map(item => reviseSubmission(item, {
                status: reread || !item.extractedText ? 'pending' : item.grading ? 'graded' : 'extracted',
                originalReviewedAt: null, reviewedOriginalRevision: null, confirmedElementIds: [],
                approvalRevoked: Boolean(item.approved || item.approvalRevoked), error: '',
                grading: item.grading ? { ...item.grading, totalScore: null } : null,
            })));
        }
        setAssessment(next);
        showEditor(false);
    };
    return <section className="workflow-stage workflow-stage--wide">
        <header className="workflow-stage__header"><div>
            <h1 ref={heading} tabIndex={-1}>내 과제와 루브릭으로 채점하기</h1>
            <p>지도안 없이 바로 채점할 수 있습니다. 단독 채점 자료는 이 화면에서만 유지되며, 다른 단계로 이동하거나 새로고침하면 사라집니다.</p>
        </div></header>
        {editing ? <RubricForm draft={draft} setDraft={setDraft} onApprove={approve} hasSubmissions={submissions.length > 0}/> : <>
            <div className={styles.sheet}>
                <div className={styles.actions}>
                    <div><span className="status-pill">교사 확인 완료</span><h2>{assessment.assessmentName}</h2></div>
                    <button type="button" className="secondary-button" disabled={active} onClick={() => showEditor(true)}>과제·루브릭 수정</button>
                </div>
                <details className={styles.preview}>
                    <summary>과제와 채점 기준 보기 · {assessment.rubric.criteria.length}개 영역 · 총 {assessment.totalPoints}점</summary>
                    <p>{assessment.task.goal}</p>
                    {assessment.rubric.criteria.map(item => <div key={item.id}>
                        <strong>{item.name}</strong>
                        {item.levels.map((level, i) => <p key={level.levelId}>{LEVEL_LABELS[i]} ({level.score}점)　{level.description}</p>)}
                    </div>)}
                </details>
                <div className={styles.heading}>
                    <div><h2>답안 번호로 구분하기</h2><p>이름과 학번을 지운 PDF를 준비해 주세요. 합본은 답안 번호 순서대로 나눕니다.</p></div>
                    <label>학생 수<select disabled={active} value={count} onChange={event => setCount(Number(event.target.value))}>
                        {Array.from({ length: MAX_SUBMISSION_FILES }, (_, i) => <option key={i} disabled={i + 1 < minimumCount} value={i + 1}>{i + 1}명</option>)}
                    </select></label>
                </div>
            </div>
            <OcrGradingStage independent assessment={assessment} students={students} submissions={submissions} onChange={setSubmissions}/>
        </>}
        {assessment && <div className={styles.clear}><button type="button" className="danger-button" disabled={active} onClick={() => {
            if (window.confirm('단독 채점의 과제, 루브릭, 연결한 PDF와 채점 결과를 모두 지울까요?')) onClear();
        }}>단독 채점 자료 모두 지우기</button></div>}
    </section>;
}

export function IndependentGrading() {
    const [session, setSession] = useState(0);
    return <OperationProvider key={session}><SubmissionFileProvider>
        <IndependentSession onClear={() => setSession(value => value + 1)}/>
    </SubmissionFileProvider></OperationProvider>;
}
