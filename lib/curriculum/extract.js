import { subjectAreaFromCode } from './scope.js';

const STANDARD_START = /^\[([0-9]{1,2}[가-힣A-Za-z]+(?:\([가-힣A-Za-z]+\))?[ⅠⅡ]?\d*-[0-9]{1,2}(?:-[0-9]{1,2})?)\]\s*(.+)$/;
const PAGE_HEADING = /^### Page (\d+)$/;

function classifyCode(code) {
    const grade = Number.parseInt(code, 10);
    if ([2, 4, 6].includes(grade)) return { schoolLevel: 'elementary', gradeBand: `${grade - 1}-${grade}` };
    if (grade === 9) return { schoolLevel: 'middle', gradeBand: '7-9' };
    return { schoolLevel: 'high', gradeBand: '10-12' };
}

// 수학과 원본의 수식 글꼴 전용 문자. PDF에서 분모가 분자보다 먼저 추출된다.
function readableFormula(text) {
    return text
        .replaceAll('\ue0fd\ue047\ue06d \ue0e7\ue0fc\ue048\ue0e8 \ue0e5\ue0fc\ue048\ue0e6', 'y=(ax+b)/(cx+d)')
        .replaceAll('\ue0fd\ue047\ue05c\ue06d \ue0e5\ue0fc\ue048\ue0e6\ue048\ue0e7', 'y=√(ax+b)+c')
        .replaceAll('\ue0fd\ue047\ue06d\ue0fc \ue0ef', 'y=k/x')
        .replaceAll('\ue0fd\ue047\ue05c\ue06d \ue0ef\ue0fc', 'y=√(kx)')
        .replaceAll('\ue0fd\ue047\ue0fc\ue0f2', 'y=xⁿ')
        .replaceAll('\ue0fd\ue047\ue0fc', 'y=x')
        .replaceAll('\ue0fc축', 'x축').replaceAll('\ue0fd축', 'y축')
        .replaceAll('\ue035× \ue035', '2×2').replaceAll('\ue0f2', 'n');
}

function finish(records, current) {
    if (!current) return null;
    current.text = current.text.replace(/\s+/g, ' ').trim();
    if (current.subject === '수학') current.text = readableFormula(current.text);
    records.push(current);
    return null;
}

export function extractStandards(markdown, metadata) {
    const records = [];
    let current = null;
    let sourcePage = 0;

    for (const raw of markdown.split(/\r?\n/)) {
        const line = raw.trim();
        const pageMatch = line.match(PAGE_HEADING);
        if (pageMatch) {
            current = finish(records, current);
            sourcePage = Number(pageMatch[1]);
            continue;
        }

        const standardMatch = line.match(STANDARD_START);
        if (standardMatch) {
            current = finish(records, current);
            const classification = classifyCode(standardMatch[1]);
            current = {
                code: standardMatch[1],
                text: standardMatch[2],
                subject: metadata.subject,
                subjectArea: subjectAreaFromCode(standardMatch[1]),
                sourceFile: metadata.sourceFile,
                sourcePage,
                ...classification,
            };
            continue;
        }

        if (!current) continue;
        if (!line || /^(?:#|•||Ÿ|【|\||※|\[|\([가-힣]\)|[가-힣]\))/.test(line)) {
            current = finish(records, current);
            continue;
        }
        current.text += ` ${line}`;
    }

    finish(records, current);
    return records;
}
