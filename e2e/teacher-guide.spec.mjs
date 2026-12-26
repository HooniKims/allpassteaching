import { expect, test } from '@playwright/test';

async function fits(page, testInfo, name) {
    const original = page.viewportSize();
    for (const width of [320, 390, 768, 820, 1024, 1366]) {
        await page.setViewportSize({ width, height: width > 700 ? 1024 : 844 });
        await page.evaluate(() => document.fonts.ready);
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, name + ' ' + width).toBeLessThanOrEqual(1);
        if (process.env.CAPTURE_LAYOUT && [390, 820, 1366].includes(width)) {
            await page.screenshot({ path: testInfo.outputPath(name + width + '.png') });
        }
    }
    await page.setViewportSize(original);
}

test('도구 이름만 검색하고 출처를 확인한 뒤 활동별로 모형을 고른다', async ({ page }, info) => {
    const searches = [];
    const hits = ['naver', 'kakao'].map(provider => ({
        provider, title: '패들렛으로 의견 모으기', date: '2026-12-20', url: 'https://example.org/' + provider,
    }));
    await page.route('**/api/**', route => {
        searches.push(route.request().postDataJSON());
        return route.fulfill({ json: { tool: { query: '패들렛', verified: true, source: 'naver+kakao', summary: '의견 공유', results: hits } } });
    });
    await page.goto('/');
    await page.getByRole('button', { name: '지도안 바로 만들기' }).click();
    await expect(page.getByLabel('학년', { exact: true })).toBeFocused();
    await page.getByLabel('학교급', { exact: true }).selectOption('elementary');
    await page.getByLabel('학년', { exact: true }).selectOption('6');
    await page.getByLabel('과목', { exact: true }).selectOption('과학');
    await page.getByLabel('수업할 개념 및 내용').fill('식물의 뿌리와 줄기를 관찰하고 색소 물 실험의 결과를 비교한다.');
    await page.locator('#lesson-tool-names').fill('패들렛');
    await page.getByRole('button', { name: '도구 검색', exact: true }).click();
    const refs = page.getByRole('list', { name: '검색한 원문' });
    await expect(refs.getByRole('link')).toHaveCount(2);
    await expect(refs).toContainText('네이버');
    await expect(refs).toContainText('카카오·다음');
    expect(searches).toEqual([{ query: '패들렛' }]);
    expect(page.context().pages()).toHaveLength(1);
    await page.getByRole('button', { name: '성취기준 찾기' }).click();
    const search = page.getByLabel('공식 성취기준 검색');
    await search.fill('존재하지않는기준');
    await expect(page.getByText(/검색 결과가 없습니다/)).toBeVisible();
    await search.fill('6과11-02');
    await page.getByRole('checkbox', { name: /6과11-02/ }).check();
    await page.getByRole('button', { name: /수업 설계 선택/ }).click();
    await page.getByRole('button', { name: '관찰하고 해결하기' }).click();
    await page.getByRole('radio', { name: '탐구·발견 학습 선택' }).check();
    await expect(page.getByText('탐구·발견 학습 · 쉬운 설명')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    if (info.project.name === 'desktop') await fits(page, info, '수업모형');
    if (info.project.name === 'desktop' && process.env.CAPTURE_LAYOUT) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByRole('radio', { name: '탐구·발견 학습 선택' }).evaluate(node => node.closest('label').scrollIntoView({ block: 'center' }));
        await page.screenshot({ path: info.outputPath('수업예시390.png') });
    }
    await page.getByRole('button', { name: '디지털 도구 쓰기' }).click();
    await expect(page.getByText(/탐구·발견 학습 선택 유지 중/)).toBeVisible();
    await expect(page.getByRole('radio')).toHaveCount(3);
    for (const name of ['거꾸로·블렌디드 학습 선택', 'TPACK 수업 설계 선택', 'SAMR 에듀테크 설계 선택']) {
        await expect(page.getByRole('radio', { name })).toBeVisible();
    }
    await page.getByRole('button', { name: '전체', exact: true }).click();
    await expect(page.getByRole('radio', { name: '탐구·발견 학습 선택' })).toBeChecked();
});
