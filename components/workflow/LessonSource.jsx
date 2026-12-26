export function LessonSource({ lessonPlan }) {
    return <section className="assessment-source-card" aria-label="AI 초안 생성 기준"><div><p className="eyebrow">수업 주제와 성취기준</p><h2>{lessonPlan.title}</h2><p>{lessonPlan.subject} · {lessonPlan.grade}{String(lessonPlan.grade).includes('학년') ? '' : '학년'}</p></div><ul>{lessonPlan.standards.map(standard => <li key={standard.code}><strong>[{standard.code}]</strong> {standard.text}</li>)}</ul></section>;
}
