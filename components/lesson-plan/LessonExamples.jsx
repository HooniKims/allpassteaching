import { useState } from 'react';
import { lessonExamples } from '@/lib/lesson-examples';

const schools = { elementary: '초', middle: '중', high: '고' };

export function LessonExamples({ onUse, hasContent }) {
    const [selected, setSelected] = useState(lessonExamples[0]);
    const [confirm, setConfirm] = useState(false);
    const { plan } = selected.draft;
    const session = plan.sessions[0];
    return <aside id="lesson-examples" tabIndex={-1} className="sample-paper" aria-label="지도안 예시">
        <div className="sample-paper__head">
            <strong>지도안 미리보기</strong>
            <span>수업 예시</span>
        </div>
        <div className="sample-picker" role="group" aria-label="수업 예시 선택">
            {lessonExamples.map(example => {
                const { schoolLevel, grade, subject } = example.draft.plan;
                return <button key={example.id} type="button" aria-pressed={example.id === selected.id}
                    onClick={() => { setSelected(example); setConfirm(false); }}>{schools[schoolLevel]}{grade} {subject}</button>;
            })}
        </div>
        <div aria-live="polite">
            <h2>{plan.title}</h2>
            <p className="sample-paper__question">{plan.essentialQuestion}</p>
            <dl>{session.stages.map(stage => <div key={stage.phase}>
                <dt>{stage.phase}<small>{stage.minutes}분</small></dt>
                <dd>{stage.studentActivities[0].replace(/^[^:]{1,16}[:：]\s*/, '')}</dd>
            </div>)}</dl>
        </div>
        {confirm ? <div className="sample-paper__confirm" role="alert">
            <p>현재 입력과 지도안을 이 예시로 바꿀까요? 기존 학습지와 평가는 그대로 남습니다.</p>
            <div className="row-actions">
                <button type="button" className="secondary-button" onClick={() => setConfirm(false)}>취소</button>
                <button type="button" onClick={() => onUse(selected.draft)}>예시로 바꾸기</button>
            </div>
        </div> : <button className="secondary-button" type="button" onClick={() => hasContent ? setConfirm(true) : onUse(selected.draft)}>예시 지도안 열고 편집하기</button>}
    </aside>;
}
