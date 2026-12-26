import { staleMaterialNotice } from '@/lib/linked-materials';
import { sourceHash } from '@/lib/source-hash';
import { useOperation } from './OperationProvider.jsx';

export function MaterialActions({ project, prepare, go, error, worksheetOpen }) {
    const { active } = useOperation();
    const { worksheet, assessment, assessmentDesign } = project;
    const plan = project.lessonSnapshot?.plan ?? project.worksheetSource;
    const notice = plan && staleMaterialNotice(sourceHash(plan), { worksheet, design: assessmentDesign, assessment });
    const pending = !worksheet || !assessment;
    const label = !worksheet && !assessment ? '학습지와 수행평가 함께 만들기'
        : !worksheet ? '학습지 만들기' : assessmentDesign ? '수행평가지 이어 만들기' : '수행평가까지 만들기';
    return <section className="material-actions" aria-label="수업 자료 이어 만들기">
        {notice ? <div role="status">
            <strong>수업 내용이 바뀌었어요</strong>
            <p>{notice}</p>
        </div> : <div><strong>{pending ? '이 수업으로 자료 만들기' : '학습지와 수행평가 확인하기'}</strong>
            <p>{pending ? '이미 만든 자료는 남겨 두고, 빠진 자료만 만듭니다.' : '과제와 채점 기준을 확인하면 답안을 채점할 수 있습니다.'}</p>
        </div>}
        <div className="row-actions">
            {worksheet && !worksheetOpen && <button type="button" className="secondary-button" onClick={() => go('worksheet')}>학습지 보기</button>}
            {(assessmentDesign || assessment) && <button type="button" className={pending ? 'secondary-button' : ''} onClick={() => go('assessment')}>수행평가 검토하기</button>}
            {pending && !notice && <button type="button" disabled={active} onClick={() => prepare(plan)}>{label}</button>}
        </div>
        {error && !notice && <p role="alert" className="form-alert">{error}</p>}
    </section>;
}
