'use client';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LessonPlanWorkspace } from '@/components/lesson-plan/LessonPlanWorkspace.jsx';
import { clearDraft, loadDraft, saveDraft } from '@/lib/draft-store';
import { clearWorkflow, createEmptyWorkflow, loadWorkflow, saveWorkflow } from '@/lib/workflow-store';
import { displayStatuses, entryOptions, preferredEntry, selectEntry } from '@/lib/workflow-entry';
import { sourceHash } from '@/lib/source-hash';
import { prepareMaterials, refreshAssessmentRequest } from '@/lib/linked-materials';
import { MaterialActions } from './MaterialActions.jsx';
import { ProjectStage } from './ProjectStage.jsx';
import { IndependentGrading } from './IndependentGrading.jsx';
import { IndependentRecords } from './IndependentRecords.jsx';
import { createSourceDraft, DirectSourceForm } from './DirectSourceForm.jsx';
import { reviseSubmission } from '@/lib/grading-generation.js';
import { ProcessTabs, teachingProcesses } from './ProcessTabs.jsx';
import { SubmissionFileProvider, useSubmissionFiles } from './SubmissionFileProvider.jsx';
import { OperationProvider, useOperation } from './OperationProvider.jsx';

function detachRestoredSubmissionFiles(project) {
    return {
        ...project,
        submissions: project.submissions.map(submission => reviseSubmission(submission, {
            status: submission.grading ? 'graded' : submission.extractedText ? 'extracted' : 'pending',
            originalAttached: false,
            originalReviewedAt: null,
            reviewedOriginalRevision: null,
            approved: false,
            approvalRevoked: Boolean(submission.approved || submission.grading),
        })),
    };
}

function TeachingWorkflowContent() {
    const submissionFiles = useSubmissionFiles();
    const [project, setProject] = useState(createEmptyWorkflow);
    const { active, runOperation, dismissNotice } = useOperation();
    const [direct, setDirect] = useState(createEmptyWorkflow);
    const [mode, setMode] = useState({});
    const [sourceDrafts, setSourceDrafts] = useState({});
    const [studentKey, setStudentKey] = useState(0);
    const [materialError, setMaterialError] = useState('');
    const [hydrated, setHydrated] = useState(false);
    const [confirmClear, setConfirmClear] = useState(false);
    const [confirmNewWorkspace, setConfirmNewWorkspace] = useState(false);
    const [storageError, setStorageError] = useState('');
    const [lessonWorkspaceKey, setLessonWorkspaceKey] = useState(0);
    const newWorkspaceDialogRef = useRef(null);
    const processTopRef = useRef(null);
    useEffect(() => {
        const loaded = detachRestoredSubmissionFiles(loadWorkflow() ?? createEmptyWorkflow());
        const draft = loadDraft();
        setProject({ ...loaded, lessonSnapshot: loaded.lessonSnapshot?.plan && !draft?.plan ? loaded.lessonSnapshot : draft ?? loaded.lessonSnapshot });
        setHydrated(true);
    }, []);
    useEffect(() => {
        if (!hydrated) return;
        const persist = () => {
            window.removeEventListener('pagehide', persist);
            if (!saveWorkflow(project)) setStorageError('이 브라우저에 저장하지 못했습니다. 사이트 데이터 설정과 남은 용량을 확인해 주세요.');
        };
        const timer = setTimeout(persist, 120);
        window.addEventListener('pagehide', persist);
        return () => {
            clearTimeout(timer);
            window.removeEventListener('pagehide', persist);
        };
    }, [hydrated, project]);
    const onLessonDraftChange = useCallback(lessonSnapshot => setProject(current => ({
        ...current, lessonSnapshot,
        assessmentRequest: refreshAssessmentRequest(current.lessonSnapshot?.plan, lessonSnapshot.plan, current.assessmentRequest),
    })), []);
    const statuses = useMemo(() => displayStatuses(project, direct, mode), [project, direct, mode]);
    const activeProcess = project.activeProcess;
    const activeProcessLabel = teachingProcesses.find(item => item.id === activeProcess)?.label ?? '현재 프로세스';
    const options = useMemo(() => entryOptions(activeProcess, project, direct), [activeProcess, project, direct]);
    const entry = selectEntry(options, mode[activeProcess]);
    const editingSource = sourceDrafts[activeProcess];
    const setSourceDraft = draft => setSourceDrafts(prev => ({ ...prev, [activeProcess]: draft }));
    const standalone = entry === 'direct';
    const current = standalone ? direct : project;
    const source = standalone && activeProcess === 'worksheet' ? direct.worksheetSource : current.lessonSnapshot?.plan;
    const isDocument = ['worksheet', 'assessment'].includes(activeProcess);
    const choose = (process, nextMode) => {
        if (active) return;
        dismissNotice();
        setMaterialError('');
        setConfirmClear(false);
        const preferred = nextMode ?? preferredEntry(activeProcess, process, entry, mode[process]);
        setMode(prev => ({ ...prev, [activeProcess]: entry, [process]: preferred }));
        setProject(prev => ({ ...prev, activeProcess: process }));
        if (activeProcess === 'lesson' && process !== activeProcess && project.lessonSnapshot?.basics
            && (project.lessonSnapshot.plan || project.lessonSnapshot.basics.intent)) saveDraft(project.lessonSnapshot);
        if (process !== activeProcess) processTopRef.current?.scrollIntoView?.({ block: 'start' });
    };
    const saveNow = next => setStorageError(saveWorkflow(next) ? '' : '이 브라우저에 저장하지 못했습니다. 사이트 데이터 설정을 확인해 주세요.');
    const prepare = async (plan, fromWorksheet = false) => {
        const target = fromWorksheet ? direct : project;
        const change = fromWorksheet ? setDirect : setProject;
        setMaterialError('');
        try {
            await runOperation({ kind: 'linked-materials', label: '수업 자료 이어 만들기', phase: 'upstageWaiting',
                cancelable: true, fallbackRangeSeconds: [30, 180] }, controls => prepareMaterials({
                    plan, worksheet: target.worksheet, design: target.assessmentDesign, assessment: target.assessment,
                    settings: refreshAssessmentRequest(target.lessonSnapshot?.plan, plan, target.assessmentRequest),
                    apply: patch => change(prev => ({
                        ...prev, ...patch, ...(fromWorksheet ? { lessonSnapshot: { plan } } : {}),
                    })),
                }, controls));
        } catch (error) {
            setMaterialError(error.message || '완료한 자료는 남아 있습니다. 다시 시도해 주세요.');
        }
    };
    const selectSource = next => {
        if (activeProcess === 'worksheet') setDirect(prev => ({ ...prev, worksheetSource: next }));
        else {
            const changed = source && sourceHash(source) !== sourceHash(next);
            if (changed && (direct.submissions.length || direct.records.length)) {
                if (!window.confirm('수업 내용을 바꾸면 따로 만든 수행평가의 답안과 채점·세특이 지워집니다. 지도안에 연결한 자료는 유지됩니다. 계속할까요?')) return;
                submissionFiles.removeMany(direct.submissions.map(item => item.id));
            }
            setDirect(prev => ({
                ...prev, lessonSnapshot: { plan: next },
                assessmentRequest: refreshAssessmentRequest(prev.lessonSnapshot?.plan, next, prev.assessmentRequest),
                ...(changed && { submissions: [], records: [] }),
                ...(changed && prev.assessment?.approved && { assessment: { ...prev.assessment, approved: false } }),
            }));
        }
        processTopRef.current?.scrollIntoView?.({ block: 'start' });
        setSourceDraft(null);
    };
    const clearStudentData = () => {
        dismissNotice();
        submissionFiles.clear();
        setDirect(prev => ({ ...prev, submissions: [], records: [] }));
        setStudentKey(value => value + 1);
        const nextProject = { ...project, submissions: [], records: [] };
        setProject(nextProject);
        setConfirmClear(false);
        setStorageError(saveWorkflow(nextProject) ? '' : '브라우저 저장소에 변경 내용을 저장하지 못했습니다. 브라우저의 사이트 데이터 설정을 확인한 뒤 다시 시도해주세요.');
    };
    useEffect(() => {
        const dialog = newWorkspaceDialogRef.current;
        if (!dialog) return;
        if (confirmNewWorkspace && !dialog.open) {
            if (typeof dialog.showModal === 'function') dialog.showModal();
            else dialog.setAttribute('open', '');
        } else if (!confirmNewWorkspace && dialog.open) {
            if (typeof dialog.close === 'function') dialog.close();
            else dialog.removeAttribute('open');
        }
    }, [confirmNewWorkspace]);
    const startNewWorkspace = () => {
        dismissNotice();
        submissionFiles.clear();
        const draftCleared = clearDraft();
        const workflowCleared = clearWorkflow();
        const storageCleared = draftCleared && workflowCleared;
        setDirect(createEmptyWorkflow());
        setMode({});
        setSourceDrafts({});
        setMaterialError('');
        setConfirmClear(false);
        setProject(createEmptyWorkflow());
        setLessonWorkspaceKey(current => current + 1);
        setConfirmNewWorkspace(false);
        setStorageError(storageCleared ? '' : '브라우저 저장소를 완전히 지우지 못했습니다. 브라우저의 사이트 데이터 설정을 확인한 뒤 다시 시도해주세요.');
    };
    const scrollToProcessTop = () => {
        processTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        document.getElementById(`process-tab-${activeProcess}`)?.focus({ preventScroll: true });
    };
    return <div className="teaching-workflow">
        <div ref={processTopRef}><ProcessTabs activeProcess={activeProcess} statuses={statuses} onChange={next => choose(next)}/></div>
        <div className="workflow-toolbar"><p>연결한 작업은 이 브라우저에 저장됩니다. 공용 기기에서는 <span className="nowrap">새 작업 시작</span>으로 지워주세요.</p>{storageError && <p className="form-alert" role="alert">{storageError}</p>}<button type="button" className="secondary-button" disabled={active} onClick={() => { setStorageError(''); setConfirmNewWorkspace(true); }}>새 작업 시작</button></div>
        <dialog ref={newWorkspaceDialogRef} className="workspace-reset-dialog" role="alertdialog" aria-labelledby="new-workspace-title" onCancel={event => { event.preventDefault(); setConfirmNewWorkspace(false); }}>
            <h2 id="new-workspace-title">새 작업 시작 확인</h2><p>현재 지도안, 학습지, 수행평가, 학생 명단과 채점·세특 기록을 모두 지웁니다. 이 작업은 되돌릴 수 없습니다.</p>
            <div><button type="button" className="secondary-button" autoFocus onClick={() => setConfirmNewWorkspace(false)}>취소</button><button type="button" className="danger-button" onClick={startNewWorkspace}>모든 작업 지우고 새로 시작</button></div>
        </dialog>
        {activeProcess === 'lesson'
            ? <div id="process-panel-lesson" role="tabpanel" aria-labelledby="process-tab-lesson">{hydrated && <LessonPlanWorkspace key={lessonWorkspaceKey}
                initialDraft={project.lessonSnapshot?.basics ? project.lessonSnapshot : undefined}
                onDraftChange={onLessonDraftChange} onPrepare={prepare}
                canBundle={!project.assessment && !project.assessmentDesign && !project.worksheet}>
                <MaterialActions project={project} prepare={prepare} error={materialError} go={process => choose(process, 'linked')}/>
            </LessonPlanWorkspace>}</div>
            : <main className="workflow-stage-shell" aria-label={`${activeProcessLabel} 작업 영역`}>
                <div id={`process-panel-${activeProcess}`} role="tabpanel" aria-labelledby={`process-tab-${activeProcess}`}>
                    <div className="source-switch">
                        {options.length > 1 && <div role="group" aria-label="자료 선택">{options.map(item =>
                            <button key={item.id} type="button" aria-pressed={entry === item.id} disabled={active}
                                onClick={() => choose(activeProcess, item.id)}>{item.label}</button>)}</div>}
                        {entry === 'manual' && mode[activeProcess] && mode[activeProcess] !== entry && options.length > 1 &&
                            <span role="status">{activeProcess === 'grading'
                                ? '방금 보던 수업의 수행평가를 아직 확인하지 않아 직접 입력 화면을 열었습니다.'
                                : '방금 보던 수업의 승인된 채점 결과가 없어 관찰 메모 화면을 열었습니다.'}</span>}
                        {entry !== 'linked' && <span>{entry === 'manual'
                            ? '이 화면을 벗어나면 직접 입력한 자료가 사라집니다.'
                            : '따로 만든 자료는 새로고침하거나 탭을 닫으면 사라집니다.'}</span>}
                        {standalone && isDocument && source && <button type="button" className="secondary-button" disabled={active}
                            onClick={() => setSourceDraft(editingSource ? null : createSourceDraft(source))}>{editingSource ? '수정 취소' : '주제와 성취기준 수정'}</button>}
                        {options.length === 1 && <button className="secondary-button" type="button"
                            onClick={() => choose(isDocument ? 'lesson' : activeProcess === 'grading' ? 'assessment' : 'grading')}>
                            {isDocument ? '지도안으로 이동' : activeProcess === 'grading' ? '수행평가로 이동' : 'OCR·채점으로 이동'}
                        </button>}
                    </div>
                    {entry === 'manual' ? activeProcess === 'grading'
                        ? <IndependentGrading key={studentKey}/> : <IndependentRecords key={studentKey}/>
                        : standalone && isDocument && (!source || editingSource)
                            ? <DirectSourceForm key={activeProcess} process={activeProcess} initialSource={source}
                                draft={editingSource} onDraftChange={setSourceDraft} onReady={selectSource}/>
                            : <ProjectStage key={entry + activeProcess} process={activeProcess} project={current} plan={source}
                                setProject={standalone ? setDirect : setProject} saveNow={standalone ? undefined : saveNow}
                                prepare={standalone ? plan => prepare(plan, true) : prepare} error={materialError} go={process => choose(process, entry)}/>}
                </div>
                {(activeProcess === 'grading' || activeProcess === 'records') && <aside className="privacy-panel" aria-label="학생 자료 보관 안내">
                    <p><strong>학생 자료 보호</strong><br/>PDF 원본은 저장하지 않습니다. <span className="nowrap">연결한 수업의 학생 이름·OCR·채점·세특은</span> 이 브라우저의 로컬 저장소에 보관됩니다. 공용 기기에서는 <span className="nowrap">새 작업 시작</span>으로 지워주세요.</p>
                    {!confirmClear && <button type="button" className="danger-button" disabled={active} onClick={() => setConfirmClear(true)}>학생 제출·채점·세특 모두 지우기</button>}
                    {confirmClear && <div className="privacy-panel__confirm" role="alert"><span>연결한 자료와 따로 만든 자료의 PDF 연결, OCR, 채점, 세특을 모두 삭제할까요? 공용 학생 명단은 유지됩니다.</span><button type="button" className="danger-button" onClick={clearStudentData}>제출·채점·세특 삭제 확인</button><button type="button" className="secondary-button" onClick={() => setConfirmClear(false)}>취소</button></div>}
                </aside>}
            </main>}
        <div className="workflow-back-to-top"><button type="button" className="secondary-button" aria-label={`${activeProcessLabel} 맨 위로`} onClick={scrollToProcessTop}>맨 위로</button></div>
    </div>;
}

export function TeachingWorkflow() {
    return <OperationProvider><SubmissionFileProvider><TeachingWorkflowContent/></SubmissionFileProvider></OperationProvider>;
}
