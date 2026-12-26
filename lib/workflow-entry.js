import { sourceHash } from './source-hash.js';
import { workflowProcessStatuses } from './workflow-lineage.js';

export function entryOptions(process, project, direct) {
    if (process === 'lesson') return [{ id: 'linked', label: '지도안' }];
    const linked = workflowProcessStatuses(project);
    const standalone = workflowProcessStatuses(direct);
    const options = [];
    const document = process === 'worksheet' || process === 'assessment';
    if (linked[process] !== 'prerequisite') {
        options.push({ id: 'linked', label: document ? '지도안에서 이어서' : process === 'grading' ? '확인한 수행평가' : '승인한 채점 결과' });
    }
    if (document || standalone[process] !== 'prerequisite') {
        options.push({ id: 'direct', label: document ? '주제부터 직접 입력' : '따로 만든 수행평가' });
    }
    if (!document) options.push({ id: 'manual', label: process === 'grading' ? '내 채점 기준 쓰기' : '관찰 메모로 쓰기' });
    return options;
}

// 상단 탭으로 이동해도 검토하던 수행평가의 출처를 따라간다.
export function preferredEntry(from, to, entry, remembered) {
    if (to === 'lesson') return 'linked';
    if (from === 'worksheet' && to === 'assessment') return entry;
    if (['assessment', 'grading', 'records'].includes(from)
        && ['assessment', 'grading', 'records'].includes(to)
        && !(entry === 'manual' && to === 'assessment')) return entry;
    return remembered;
}

export function selectEntry(options, preferred) {
    if (!preferred) return options[0].id;
    if (options.some(item => item.id === preferred)) return preferred;
    // 선택한 자료가 미승인 상태라면 다른 학급의 명단이나 점수를 자동으로 열지 않는다.
    return options.some(item => item.id === 'manual') ? 'manual' : options[0].id;
}

export function displayStatuses(project, direct, mode = {}) {
    const result = workflowProcessStatuses(project);
    if (!project.lessonSnapshot?.plan) result.lesson = 'start';
    if (!project.worksheet && result.worksheet === 'review') result.worksheet = 'ready';
    if (!project.assessment && !project.assessmentDesign && result.assessment === 'review') result.assessment = 'ready';
    if (project.assessmentDesign && !project.assessment?.approved && result.assessment === 'review') result.assessment = 'draft';
    if (!project.submissions.length && result.grading === 'review') result.grading = 'ready';
    if (!project.records.length && result.records === 'review') result.records = 'ready';
    if (direct) {
        const other = displayStatuses(direct);
        for (const id of ['worksheet', 'assessment', 'grading', 'records']) {
            if (mode[id] === 'manual') {
                result[id] = 'prerequisite';
                continue;
            }
            if (result[id] !== 'prerequisite' && mode[id] !== 'direct') continue;
            if (id === 'worksheet') {
                if (direct.worksheet) result[id] = direct.worksheet.sourceHash === sourceHash(direct.worksheetSource) ? 'complete' : 'review';
                else if (direct.worksheetSource) result[id] = 'ready';
                else result[id] = 'prerequisite';
            } else if (mode[id] === 'direct' || !mode[id]) result[id] = other[id];
        }
    }
    return result;
}
