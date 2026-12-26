import { sourceHash } from '@/lib/source-hash';
import { useCallback } from 'react';
import { normalizeRecordTargetBytes } from '@/lib/record-length';
import { removeStudentFromProject, replaceProjectRoster } from '@/lib/student-roster.js';
import { WorksheetStage } from './WorksheetStage.jsx';
import { AssessmentDesignStage } from './AssessmentDesignStage.jsx';
import { OcrGradingStage } from './OcrGradingStage.jsx';
import { RecordsStage } from './RecordsStage.jsx';
import { useSubmissionFiles } from './SubmissionFileProvider.jsx';
import { MaterialActions } from './MaterialActions.jsx';
import { workflowProcessStatuses } from '@/lib/workflow-lineage';

export function ProjectStage({ process, project, setProject, plan, go, prepare, error, saveNow }) {
    const files = useSubmissionFiles();
    const updateSubmissions = useCallback(updater => setProject(current => {
        const submissions = typeof updater === 'function' ? updater(current.submissions) : updater;
        const ids = new Set(submissions.map(item => item.id));
        return { ...current, submissions, records: current.records.filter(record => ids.has(record.submissionId)) };
    }), [setProject]);
    const updateRecords = useCallback(updater => setProject(current => ({ ...current, records: typeof updater === 'function' ? updater(current.records) : updater })), [setProject]);
    const updateStudents = useCallback(updater => setProject(current => replaceProjectRoster(current, typeof updater === 'function' ? updater(current.students) : updater)), [setProject]);
    const deleteStudent = studentId => {
        files.removeMany(project.submissions.filter(item => item.studentId === studentId).map(item => item.id));
        const next = removeStudentFromProject(project, studentId);
        setProject(next);
        saveNow?.(next);
    };
    const patch = fields => setProject(current => ({ ...current, ...fields }));
    const statuses = workflowProcessStatuses(project);
    const temporary = plan?.sourceKind === 'direct';
    const sourceMatches = !project.lessonSnapshot?.plan || sourceHash(plan) === sourceHash(project.lessonSnapshot.plan);
    if (process === 'worksheet') return <>
        <WorksheetStage lessonPlan={plan} value={project.worksheet} onChange={worksheet => patch({ worksheet })}/>
        {sourceMatches && project.worksheet?.sourceHash === sourceHash(plan) && (temporary || statuses.worksheet === 'complete')
            && <MaterialActions project={project} go={go} prepare={() => prepare(plan)} error={error} worksheetOpen/>}
    </>;
    if (process === 'assessment') return <>
        <AssessmentDesignStage lessonPlan={plan} design={project.assessmentDesign} value={project.assessment}
            request={project.assessmentRequest}
            onDesignChange={assessmentDesign => setProject(current => ({
                ...current, assessmentDesign,
                assessment: current.assessment?.approved ? { ...current.assessment, approved: false } : current.assessment,
            }))}
            onRequestChange={assessmentRequest => patch({ assessmentRequest })}
            onChange={assessment => patch({ assessment })}/>
        {statuses.assessment === 'complete' && <div className="step-actions"><button type="button" onClick={() => go('grading')}>이 기준으로 답안 채점하기</button></div>}
    </>;
    const { assessment, students, submissions, records, recordTargetBytes } = project;
    if (process === 'grading') return <>
        <OcrGradingStage {...{ assessment, students, submissions, records, temporary }} onStudentsChange={updateStudents} onDeleteStudent={deleteStudent} onChange={updateSubmissions}/>
        {statuses.records !== 'prerequisite' && <div className="step-actions"><button type="button" onClick={() => go('records')}>승인한 결과로 세특 쓰기</button></div>}
    </>;
    return <RecordsStage lessonPlan={plan} {...{ assessment, students, submissions, records, recordTargetBytes }}
        onTargetBytesChange={value => patch({ recordTargetBytes: normalizeRecordTargetBytes(value) })} onChange={updateRecords}/>;
}
