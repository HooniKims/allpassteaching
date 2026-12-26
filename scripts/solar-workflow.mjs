// node --env-file=.env scripts/solar-workflow.mjs
// 아래 가상 수업 자료만 사용하며 실제 API 호출 비용이 발생한다.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'vite';
import { instructionModels } from '../data/instruction-models.js';
import { linkedAssessmentRequest } from '../lib/linked-materials.js';
import { resolveUpstageModel } from '../lib/upstage/client.js';
import { sourceHash } from '../lib/source-hash.js';
import { canonicalGradingSourceRef } from '../lib/grading-evidence.js';
import { gradingSourceHash } from '../lib/workflow-lineage.js';

if (!process.env.UPSTAGE_API_KEY?.trim()) throw new Error('UPSTAGE_API_KEY를 설정해주세요.');
// 이 실행에서만 사용하는 시험용 키로 채점과 세특 승인 절차를 검증한다.
process.env.GRADING_INTEGRITY_SECRET = randomBytes(32).toString('hex');
const server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, watch: null },
    resolve: { alias: { '@': process.cwd() } },
    optimizeDeps: { noDiscovery: true },
});

async function post(route, body) {
    const { POST } = await server.ssrLoadModule('/app/api/' + route + '/route.js');
    const started = performance.now();
    const response = await POST(new Request('http://localhost/api/' + route, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }));
    const result = await response.json();
    console.log(route, body.phase || body.mode || '', response.status, Math.round(performance.now() - started) + 'ms');
    if (!response.ok) {
        const paths = result.issues?.map(issue => issue.path?.join('.')).slice(0, 5) ?? [];
        throw new Error([route, result.code, ...paths].join(' '));
    }
    return result;
}

async function run() {
    console.log('모의 수업 ·', resolveUpstageModel());
    const basics = {
        schoolLevel: 'elementary', grade: '6', subject: '과학', mode: 'single', sessions: 1, sessionMinutes: 40,
        intent: '식물의 각 기관의 구조를 관찰하고 색소 물 실험으로 줄기의 구조와 기능을 설명한다.',
    };
    const { recommendations } = await post('recommend-standards', {
        schoolLevel: basics.schoolLevel, gradeBand: '5-6', subject: basics.subject, query: basics.intent,
    });
    const standard = recommendations.find(item => item.code === '6과11-02');
    assert.ok(standard, '식물의 구조와 기능 성취기준 누락');
    const { plan: lessonPlan } = await post('generate-plan', {
        basics, standards: [standard], instructionModel: instructionModels.find(item => item.id === 'inquiry'),
    });
    assert.equal(lessonPlan.standards[0].text, standard.text);
    assert.equal(lessonPlan.sessions[0].stages.reduce((sum, stage) => sum + stage.minutes, 0), 40);
    const generationRequest = { additionalRequirements: '', questionTypes: ['descriptive'] };
    const { worksheet } = await post('generate-worksheet', { lessonPlan, selectedFormatId: 'inquiry-experiment', generationRequest });
    assert.equal(worksheet.standards[0].code, standard.code);
    assert.ok(worksheet.teacherKey.answers.length);
    const assessmentRequest = linkedAssessmentRequest(lessonPlan, { ...worksheet, sourceHash: sourceHash(lessonPlan) });
    const { assessmentDesign } = await post('generate-assessment', { phase: 'design', lessonPlan, assessmentRequest });
    const { assessment: generated } = await post('generate-assessment', { phase: 'student-sheet', lessonPlan, assessmentDesign });
    assert.ok(generated.studentSheet.document.sections.length);
    assert.equal(generated.rubric.criteria.reduce((sum, criterion) => sum + criterion.maxPoints, 0), assessmentRequest.totalPoints);
    const assessment = { ...generated, approved: true, sourceHash: sourceHash(lessonPlan) };
    const student = { id: 'mock', grade: '6', className: '가상', number: 1, name: '가상 학습자' };
    const elements = [
        '셀러리의 줄기를 가로로 잘라 단면을 보니 가장자리에 작은 구멍이 여러 개 있었다.',
        '크기가 비슷한 셀러리 두 개를 각각 붉은 색소 물과 맑은 물에 넣고 같은 시간 동안 두었다.',
        '삼십 분 뒤 색소 물에 넣은 줄기의 단면에서는 붉은 점이 보였고 맑은 물에 넣은 쪽은 변하지 않았다.',
        '세로로 자른 단면에는 붉은 선이 잎까지 길게 이어졌다.',
        '붉은 선이 나타난 물관을 따라 줄기가 뿌리에서 흡수한 물을 잎으로 전달한다고 결론지었다.',
        '처음에는 줄기 전체가 붉어졌다고 썼지만 친구의 조언에 따라 단면을 다시 보고 물이 이동한 부분만 붉어졌다고 고쳤다.',
    ].map((text, i) => ({
        text, id: 'e' + i, page: 1, category: 'paragraph', confidence: 0.99,
        coordinates: [{ x: 0.1, y: i / 10 }, { x: 0.8, y: (i + 1) / 10 }],
    }));
    const input = {
        submissionId: 'synthetic-only', studentId: student.id, studentName: student.name, originalRevision: 1,
        elements, extractedText: elements.map(element => element.text).join('\n'),
    };
    const { grading, gradingRevision } = await post('grade-submission', { ...input, assessment });
    assert.equal(grading.totalScore, null);
    assert.ok(grading.criteria.every(item => !item.teacherConfirmed));
    assert.equal(grading.criteria.length, assessment.rubric.criteria.length);
    const flagged = grading.criteria.filter(item => item.status === 'teacher_review');
    assert.ok(flagged.every(item => item.score === null && item.selectedLevelId === null));
    console.log('모의 교사 검토 전 · 교사 판단 필요', flagged.length, '총점 미확정');
    // 가상 답안에서 ① 물관의 기능 ② 대조 실험 ③ 관찰 결과 ④ 피드백 반영을 직접 연결한다.
    // 실제 앱의 교사 검토와 같은 서버 검증을 받으며 실제 학습자 자료는 입력받지 않는다.
    const samples = [elements[4], elements[1], elements[2], elements[5]];
    assert.equal(grading.criteria.length, samples.length);
    const criteria = grading.criteria.map((item, index) => {
        const criterion = assessment.rubric.criteria[index];
        const level = criterion.levels[1];
        const source = samples[index];
        return {
            criterionId: criterion.id, status: 'scored', decisionSource: 'teacher', reviewRequired: true,
            selectedLevelId: level.levelId, score: level.score, teacherConfirmed: true,
            sourceRefs: [canonicalGradingSourceRef(source)], evidence: source.text, confidence: item.confidence,
            reason: criterion.name + '에 해당하는 실험 기록을 확인함.', feedback: '관찰한 결과를 근거로 설명을 보완하세요.',
        };
    });
    const review = {
        originalAttached: true, originalReviewedAt: new Date().toISOString(), reviewedOriginalRevision: 1,
        confirmedElementIds: [], gradingRevision: gradingRevision + 1,
    };
    const { grading: approved } = await post('grade-submission', {
        mode: 'finalize', ...input, ...review, assessment,
        grading: {
            ...grading, criteria, provisionalTotal: criteria.reduce((sum, item) => sum + item.score, 0),
            sourceHash: gradingSourceHash(assessment, input.extractedText, elements, criteria, { ...input, ...review }),
        },
    });
    const submission = { ...input, ...review, id: input.submissionId, approved: true, grading: approved, sourceHash: approved.sourceHash };
    const { context } = await post('authorize-record-generation', { lessonPlan, assessment, students: [student], submissions: [submission] });
    const { record } = await post('generate-record', {
        lessonPlan, assessment, student, submission, roster: [student], targetBytes: 700, recordContext: context,
    });
    assert.ok(record.claims.length && Buffer.byteLength(record.text) <= 700);
    console.log('가상 자료 검증 완료 · 학습지 답안', worksheet.teacherKey.answers.length, '평가영역', grading.criteria.length, '세특', Buffer.byteLength(record.text), '바이트');
}

try {
    await run();
} finally {
    await server.close();
}
