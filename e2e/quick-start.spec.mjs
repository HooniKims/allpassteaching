import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { makeGeneratedPlan } from '../tests/fixtures/lesson-plan.mjs';
import { makeAssessment, makeWorksheet } from '../tests/fixtures/workflow.mjs';
import { extractAssessmentDesign } from '../lib/assessment-design.js';

const viewports = [[320, 650], [390, 844], [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1366, 900]];

async function checkScreens(page, name, testInfo) {
    const original = page.viewportSize();
    for (const [width, height] of viewports) {
        await page.setViewportSize({ width, height });
        await page.evaluate(() => document.fonts.ready);
        const overflow = await page.evaluate(() => ({
            width: document.documentElement.scrollWidth,
            controls: [...document.querySelectorAll('button, select, input, textarea')].filter(item => {
                const rect = item.getBoundingClientRect();
                return rect.width > 2 && (rect.left < -1 || rect.right > innerWidth + 1) && !item.closest('[hidden]');
            }).map(item => (item.getAttribute('aria-label') || item.textContent).slice(0, 35)).slice(0, 5),
        }));
        expect.soft(overflow.width, name + ' ' + width + ' ' + overflow.controls).toBeLessThanOrEqual(width + 1);
        if (process.env.CAPTURE_LAYOUT && [390, 820, 1024].includes(width)) {
            await page.screenshot({ path: testInfo.outputPath(name + width + '.png') });
        }
    }
    await page.setViewportSize(original);
}

test('예시를 네트워크 생성 없이 열어 편집하고 한글 파일로 받는다', async ({ page }, testInfo) => {
    const calls = [];
    await page.route('**/api/generate-*', route => { calls.push(route.request().url()); return route.abort(); });
    await page.goto('/');
    await page.getByRole('button', { name: '초3 과학' }).click();
    await expect(page.getByRole('heading', { name: /소리가 멎는 순간/ })).toBeVisible();
    await page.getByRole('button', { name: '예시 지도안 열고 편집하기' }).click();
    await expect(page.getByLabel('1차시 수업 제목')).toHaveValue(/소리가 멎는 순간/);
    await page.getByLabel('1차시 수업 제목').fill('떨림을 눈으로 확인하는 실험');
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '한글 파일 만들기', exact: true }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.hwp$/);
    expect((await readFile(await download.path())).subarray(0, 8).toString('hex')).toBe('d0cf11e0a1b11ae1');
    expect(calls).toEqual([]);
    expect(page.context().pages()).toHaveLength(1);
    await page.getByRole('tab', { name: /학습지/ }).click();
    await page.getByRole('tab', { name: /지도안/ }).click();
    await expect(page.getByLabel('1차시 수업 제목')).toHaveValue('떨림을 눈으로 확인하는 실험');
    if (testInfo.project.name === 'desktop') await checkScreens(page, '지도안', testInfo);
});

test('한 번에 만들기는 문항을 평가에 연결하고 교사가 확인한 뒤에만 채점한다', async ({ page }, testInfo) => {
    const plan = makeGeneratedPlan();
    const worksheet = makeWorksheet();
    const assessment = makeAssessment();
    const order = [];
    let request;
    await page.route('**/api/**', route => {
        const path = new URL(route.request().url()).pathname;
        const body = route.request().postDataJSON();
        order.push(body.phase || path);
        if (path === '/api/recommend-standards') return route.fulfill({ json: { recommendations: plan.standards } });
        if (path === '/api/generate-plan') return route.fulfill({ json: { plan } });
        if (path === '/api/generate-worksheet') return route.fulfill({ json: { worksheet } });
        if (body.phase === 'design') {
            request = body.assessmentRequest;
            return route.fulfill({ json: { assessmentDesign: extractAssessmentDesign(assessment) } });
        }
        if (body.phase === 'student-sheet') return route.fulfill({ json: { assessment } });
        return route.abort();
    });
    await page.goto('/');
    await page.getByLabel('학교급', { exact: true }).selectOption('elementary');
    await page.getByLabel('학년', { exact: true }).selectOption('5');
    await page.getByLabel('과목', { exact: true }).selectOption('과학');
    await page.getByLabel('수업할 개념 및 내용').fill('식물 기관의 구조와 기능을 관찰하고 탐구한다.');
    await page.getByLabel('학습지와 수행평가도 함께 만들기').check();
    await page.getByRole('button', { name: '한 번에 만들기' }).click();
    await page.getByRole('button', { name: '수행평가 검토하기' }).click();
    await expect(page.getByRole('button', { name: '수행평가·루브릭 확인 완료' })).toBeEnabled();
    expect(order).toEqual(['/api/recommend-standards', '/api/generate-plan', '/api/generate-worksheet', 'design', 'student-sheet']);
    expect(request.additionalRequirements).toContain(worksheet.document.sections[0].questions[0].prompt);
    expect(request.additionalRequirements).not.toContain(worksheet.teacherKey.answers[0].answer);
    await expect(page.getByRole('button', { name: '이 기준으로 답안 채점하기' })).toHaveCount(0);
    if (testInfo.project.name === 'desktop') await checkScreens(page, '수행평가', testInfo);
    await page.getByRole('button', { name: '수행평가·루브릭 확인 완료' }).click();
    await page.getByRole('button', { name: '이 기준으로 답안 채점하기' }).click();
    await expect(page.getByRole('heading', { name: /학생 PDF/ })).toBeVisible();
    if (testInfo.project.name === 'desktop') await checkScreens(page, '채점', testInfo);
    await page.getByRole('tab', { name: /학습지/ }).click();
    await expect(page.getByLabel('학습지 제목')).toHaveValue(worksheet.document.title);
    if (testInfo.project.name === 'desktop') await checkScreens(page, '학습지', testInfo);
});

test('다섯 탭 모두 앞 문서 없이 열고 휴대폰과 태블릿에서 사용한다', async ({ page }, testInfo) => {
    await page.goto('/');
    const labels = ['어떤 수업을 준비하시나요?', '학습지 바로 만들기', '수행평가 바로 만들기', '내 과제와 루브릭으로 채점하기', '관찰 메모로 세특 쓰기'];
    for (const [index, label] of labels.entries()) {
        await page.getByRole('tablist', { name: '5단계 프로세스' }).getByRole('tab').nth(index).click();
        await expect(page.getByRole('heading', { level: 1, name: label })).toBeVisible();
        if (testInfo.project.name === 'desktop') await checkScreens(page, '단독' + index, testInfo);
    }
});

test('지도안 없이 만든 학습지는 같은 수업의 평가와 채점으로 이어지고 새로고침하면 사라진다', async ({ page }) => {
    const worksheet = makeWorksheet();
    const assessment = makeAssessment();
    const topic = '식물의 기관을 관찰하는 단독 실험';
    const calls = [];
    await page.route('**/api/**', route => {
        const { lessonPlan, phase } = route.request().postDataJSON();
        calls.push({ lessonPlan, phase });
        if (route.request().url().endsWith('/generate-worksheet')) return route.fulfill({ json: { worksheet } });
        if (phase === 'design') return route.fulfill({ json: { assessmentDesign: extractAssessmentDesign(assessment) } });
        if (phase === 'student-sheet') return route.fulfill({ json: { assessment } });
        return route.abort();
    });
    await page.goto('/');
    await page.getByRole('tab', { name: /학습지/ }).click();
    await page.getByRole('combobox', { name: '학교급', exact: true }).selectOption('elementary');
    await page.getByRole('combobox', { name: '학년', exact: true }).selectOption('5');
    await page.getByRole('combobox', { name: '과목', exact: true }).selectOption('과학');
    await page.getByLabel('수업 주제').fill(topic);
    await page.getByRole('searchbox').fill('6과11-02');
    await page.getByRole('checkbox', { name: /6과11-02/ }).check();
    await page.getByRole('button', { name: '학습지 설정하기' }).click();
    await expect(page.getByRole('heading', { name: topic })).toBeVisible();
    await page.getByRole('button', { name: '학습지 생성하기' }).click();
    await page.getByRole('button', { name: '수행평가까지 만들기' }).click();
    await page.getByRole('button', { name: '수행평가 검토하기' }).click();
    await page.getByRole('button', { name: '수행평가·루브릭 확인 완료' }).click();
    await page.getByRole('tab', { name: /OCR·채점/ }).click();
    await expect(page.getByRole('button', { name: '따로 만든 수행평가' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('heading', { name: /학생 PDF/ })).toBeVisible();
    expect(calls.map(item => item.phase)).toEqual([undefined, 'design', 'student-sheet']);
    for (const { lessonPlan } of calls) {
        expect(lessonPlan).toMatchObject({ sourceKind: 'direct', title: topic, subject: '과학' });
        expect(lessonPlan.sessions).toBeUndefined();
    }
    await page.reload();
    await page.getByRole('tab', { name: /학습지/ }).click();
    await expect(page.getByLabel('수업 주제')).toHaveValue('');
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(topic);
});
