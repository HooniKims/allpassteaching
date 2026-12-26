import { expect, test } from '@playwright/test';
import { PDFDocument } from 'pdf-lib';
import { canonicalGradingOrigin, canonicalGradingSourceRef } from '../lib/grading-evidence.js';
import { gradingSourceHash } from '../lib/workflow-lineage.js';

const elements = ['첫 번째 기사는 자전거 도로 확대를 주장한다.', '두 번째 기사는 안전 통계로 근거를 제시했다.'].map((text, index) => ({
    id: `text-${index}`, text, page: 1, category: 'text', confidence: .97,
    coordinates: [{ x: .1, y: .1 }, { x: .8, y: .2 }],
}));
const extractedText = elements.map(element => element.text).join('\n');

function draft(input) {
    const criteria = input.assessment.rubric.criteria.map((criterion, index) => ({
        status: 'scored', criterionId: criterion.id, selectedLevelId: criterion.levels[0].levelId,
        score: criterion.levels[0].score, confidence: .96, evidence: elements[index].text,
        sourceRefs: [canonicalGradingSourceRef(elements[index])], reason: '기준에 맞는 사례를 제시했습니다.',
        feedback: '다른 근거도 찾아보세요.', decisionSource: 'ai', teacherConfirmed: false, reviewRequired: false,
    }));
    const gradingRevision = input.gradingRevision + 1;
    return { gradingRevision, grading: {
        criteria, provisionalTotal: 100, totalScore: null, summary: '주장과 근거를 구분했습니다.', nextSteps: '다른 사례도 비교해 보세요.',
        reviewOrigins: criteria.map(canonicalGradingOrigin), originRevision: gradingRevision, originToken: 'a'.repeat(64),
        sourceHash: gradingSourceHash(input.assessment, extractedText, elements, criteria, input),
    } };
}

async function checkWidth(page, testInfo, name) {
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => {
        const fields = [...document.querySelectorAll('.workflow-stage :is(input,textarea,select,button)')];
        return {
            page: document.documentElement.scrollWidth - window.innerWidth,
            controls: fields.filter(field => {
                const rect = field.getBoundingClientRect();
                return rect.width && (rect.left < -1 || rect.right > window.innerWidth + 1);
            }).map(field => field.outerHTML.slice(0, 120)),
        };
    });
    expect(overflow.page).toBeLessThanOrEqual(1);
    expect(overflow.controls).toEqual([]);
    if (process.env.GRADING_SCREENSHOTS) await page.screenshot({ path: testInfo.outputPath(name + '.png'), fullPage: true });
}

for (const width of [360, 390, 768, 1024, 1366, 1920]) {
    test(`직접 입력한 채점 기준과 합본 PDF를 ${width}px에서 검토한다`, async ({ page }, testInfo) => {
        const calls = [];
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.setViewportSize({ width, height: 900 });
        await page.route('**/api/**', async route => {
            const path = new URL(route.request().url()).pathname;
            calls.push(path);
            if (path === '/api/ocr') return route.fulfill({ json: { elements, extractedText, pageCount: 1, autoScoreAllowed: true } });
            if (path === '/api/grade-submission') return route.fulfill({ json: draft(route.request().postDataJSON()) });
            return route.abort();
        });
        await page.goto('/');
        await page.getByRole('tab', { name: /OCR·채점/ }).click();
        await expect(page.getByRole('heading', { level: 1, name: /내 과제와 루브릭/ })).toBeVisible();
        await page.getByLabel('과제명', { exact: true }).fill('두 기사 비교하기');
        await page.getByLabel('과제 내용', { exact: true }).fill('두 기사에서 주장과 근거를 구분해 적으세요.');
        const criteria = ['주장 비교', '근거 활용'];
        for (const [index, criterion] of criteria.entries()) {
            const label = '평가영역 ' + (index + 1);
            await page.getByLabel(label, { exact: true }).fill(criterion);
            for (const [i, level] of ['A', 'B', 'C'].entries()) {
                await page.getByLabel(label + ' ' + level + ' 수준 기준').fill(['두 기사에서 ', '한 기사에서 ', '답안에서 '][i] + criterion + (i === 2 ? ' 확인이 어려움' : ' 확인'));
            }
        }
        await page.getByRole('checkbox', { name: /점수를 직접 확인/ }).check();
        await checkWidth(page, testInfo, 'rubric');
        await page.getByRole('button', { name: '확인한 기준으로 채점 시작' }).click();
        await page.getByRole('combobox', { name: '학생 수' }).selectOption('2');
        await page.getByRole('radio', { name: '답안 번호 순서 합본 PDF' }).check();
        await page.getByLabel('각 학생 묶음 첫 페이지가 수행평가 안내 표지').check();
        const document = await PDFDocument.create();
        for (let i = 0; i < 4; i++) document.addPage([300, 420]);
        await page.getByLabel('답안 번호 순서 합본 PDF 파일').setInputFiles({ name: '익명-예시.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await document.save()) });
        await expect(page.getByText('예상 4쪽 · 실제 4쪽')).toBeVisible();
        await checkWidth(page, testInfo, 'packet');
        expect(calls).toEqual([]);
        await page.getByRole('button', { name: 'PDF 연결하고 OCR·채점 초안 만들기' }).click();
        await expect(page.locator('.grading-editor')).toHaveCount(2);
        expect(calls.sort()).toEqual(['/api/grade-submission', '/api/grade-submission', '/api/ocr', '/api/ocr']);
        const submission = page.locator('.submission-item').first();
        const tab = submission.getByRole('tab', { name: '채점 결과' });
        if (await tab.isVisible()) await tab.click();
        await expect(submission.getByText('임시 합계 100점')).toBeVisible();
        await expect(submission.getByRole('button', { name: '답안 1 채점 승인' })).toBeDisabled();
        await checkWidth(page, testInfo, 'review');
        const stored = await page.evaluate(() => JSON.stringify([window.localStorage, window.sessionStorage]));
        expect(stored).not.toContain('익명-예시.pdf');
        expect(stored).not.toContain('자전거 도로');
        expect(stored).not.toContain('두 기사 비교하기');
        expect(errors).toEqual([]);
        await page.getByRole('tab', { name: /세특/ }).click();
        await page.getByRole('tab', { name: /OCR·채점/ }).click();
        await expect(page.getByLabel('과제명', { exact: true })).toHaveValue('');
    });
}
