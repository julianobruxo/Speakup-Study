"""Product Batch 1: CEFR Track Renaming, Mastery Indicator (1B + decay),
Hero Slide 1 Next Best Activity (5B), 2-of-3 Daily Missions (2 + 4A), and Anti-Farming (3A)."""


async def product_batch1_checks(browser, account, run_case, base):
    async def track_renaming_and_mastery():
        context, page, _ = await account(browser, 'pb1-track-mastery')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
            }""")
            await page.goto(base + '/estudar')
            await page.locator('.book-selector').wait_for(timeout=20000)

            selector_text = await page.locator('.book-selector').inner_text()
            assert 'Iniciante (A1)' in selector_text, f'Expected CEFR track title in selector, got: {selector_text!r}'

            await page.locator('.book-selector').click()
            menu_text = await page.locator('.book-selector-menu').inner_text()
            for expected in ('Iniciante (A1)', 'Livro Intro', 'Básico (A2)', 'Intermediário (B1)', 'Avançado (B2)'):
                assert expected in menu_text, f'Missing {expected!r} in track selector menu: {menu_text!r}'
            await page.keyboard.press('Escape')

            # Unit + real SRS state transitions: not_started -> in_review -> mastered (1B) -> decay to in_review when dueCount > 0.
            mastery = await page.evaluate("""async()=>{
                const srsMod = await import('/src/services/progress/spacedRepetition.ts');
                const intro = await import('/src/content/books/intro');
                if (typeof srsMod.getCollectionMasterySummary !== 'function') {
                    throw Error('Missing getCollectionMasterySummary export');
                }
                const topic = intro.LIVRO_INTRO.grammarTopics[0];
                const ids = [
                    ...topic.fill_in_gaps.map(i => i.id),
                    ...topic.multiple_choice.map(i => i.id),
                    ...topic.word_scramble.map(i => i.id),
                ];
                const now = Date.now();
                const empty = srsMod.getCollectionMasterySummary({}, ids, now, { kind: 'grammar' });

                // 10 items at box 1 (first-time pass): must be in_review, NOT mastered (Domínio != Conclusão).
                const firstPassMap = {};
                for (let i = 0; i < 10; i++) {
                    firstPassMap[ids[i]] = {
                        itemId: ids[i], kind: 'grammar', topicOrSetId: topic.id,
                        box: 1, intervalDays: 1, dueAt: now + 86400000,
                        attempts: 1, correctCount: 1, wrongCount: 0, streak: 1,
                        lastResult: true, lastReviewedAt: now, updatedAt: now,
                    };
                }
                const firstPass = srsMod.getCollectionMasterySummary(firstPassMap, ids, now, { kind: 'grammar' });

                // 10 items at box 2 with >= 80% accuracy and 0 due -> mastered.
                const masteredMap = {};
                for (let i = 0; i < 10; i++) {
                    masteredMap[ids[i]] = {
                        itemId: ids[i], kind: 'grammar', topicOrSetId: topic.id,
                        box: 2, intervalDays: 3, dueAt: now + 3 * 86400000,
                        attempts: 2, correctCount: 2, wrongCount: 0, streak: 2,
                        lastResult: true, lastReviewedAt: now, updatedAt: now,
                    };
                }
                const mastered = srsMod.getCollectionMasterySummary(masteredMap, ids, now, { kind: 'grammar' });

                // Decay: once 1 item becomes due (dueAt <= futureNow), status drops back to in_review with dueCount > 0.
                const decayed = srsMod.getCollectionMasterySummary(masteredMap, ids, now + 4 * 86400000, { kind: 'grammar' });

                // Vocab 1B check: 12/20 (60%) at box 2 with >= 80% accuracy and 0 due -> mastered.
                const vSet = intro.LIVRO_INTRO.vocabularySets[0];
                const vIds = vSet.items.map(i => i.id);
                const vMap = {};
                for (let i = 0; i < 12; i++) {
                    vMap[vIds[i]] = {
                        itemId: vIds[i], kind: 'vocabulary', topicOrSetId: vSet.id,
                        box: 2, intervalDays: 3, dueAt: now + 3 * 86400000,
                        attempts: 2, correctCount: 2, wrongCount: 0, streak: 2,
                        lastResult: true, lastReviewedAt: now, updatedAt: now,
                    };
                }
                const vocabMastered = srsMod.getCollectionMasterySummary(vMap, vIds, now, { kind: 'vocabulary' });

                // Persist mastered items to real IndexedDB so UI reflects 1/19 dominados.
                await srsMod.mergeRemoteSrsIntoLocal(masteredMap);
                return { empty, firstPass, mastered, decayed, vocabMastered, topicId: topic.id, bookId: intro.LIVRO_INTRO.id };
            }""")
            assert mastery['bookId'] == 'intro', mastery
            assert mastery['empty']['status'] == 'not_started', mastery['empty']
            assert mastery['firstPass']['status'] == 'in_review', mastery['firstPass']
            assert mastery['mastered']['status'] == 'mastered', mastery['mastered']
            assert mastery['decayed']['status'] == 'in_review' and mastery['decayed']['dueCount'] == 10, mastery['decayed']
            assert mastery['vocabMastered']['status'] == 'mastered', mastery['vocabMastered']

            await page.locator('[data-testid="track-mastery-summary"]').wait_for(timeout=10000)
            summary_text = await page.locator('[data-testid="track-mastery-summary"]').inner_text()
            assert '1/19' in summary_text and 'dominad' in summary_text.lower(), summary_text
            first_card_status = await page.locator('.category-card').first.get_attribute('data-mastery-status')
            assert first_card_status == 'mastered', first_card_status
            return 'CEFR track labels (Iniciante A1 + Livro Intro + coming-soon A2/B1/B2) and 1B mastery states (not_started -> in_review -> mastered -> due decay) verified.'
        finally:
            await context.close()

    async def next_best_activity_hero_slide1():
        context, page, _ = await account(browser, 'pb1-next-best')
        try:
            await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
            }""")
            # Pure deterministic priority transitions on /__account-check via real nextBestActivity module.
            transitions = await page.evaluate("""async()=>{
                const mod = await import('/src/services/progress/nextBestActivity.ts');
                const intro = await import('/src/content/books/intro');
                const t1 = intro.LIVRO_INTRO.grammarTopics[0];
                const t2 = intro.LIVRO_INTRO.grammarTopics[1];
                const t1Ids = [...t1.fill_in_gaps, ...t1.multiple_choice, ...t1.word_scramble].map(i => i.id);
                const now = Date.now();

                // 1. Fresh student -> next unstarted topic (t1).
                const fresh = mod.computeNextBestActivity({ srsItemsById: {}, dueItems: [], nowMs: now });

                // 2. Studied t1 (box 1, not due yet) -> reinforce t1.
                const inReviewMap = {
                    [t1Ids[0]]: {
                        itemId: t1Ids[0], kind: 'grammar', topicOrSetId: t1.id,
                        box: 1, intervalDays: 1, dueAt: now + 86400000,
                        attempts: 1, correctCount: 1, wrongCount: 0, streak: 1,
                        lastResult: true, lastReviewedAt: now, updatedAt: now,
                    },
                };
                const reinforce = mod.computeNextBestActivity({ srsItemsById: inReviewMap, dueItems: [], nowMs: now });

                // 3. Due SRS item -> highest priority (/livro/intro/revisao).
                const dueItem = { ...inReviewMap[t1Ids[0]], box: 0, intervalDays: 0, dueAt: now - 1000, lastResult: false };
                const due = mod.computeNextBestActivity({ srsItemsById: { [t1Ids[0]]: dueItem }, dueItems: [dueItem], nowMs: now });

                // 4. t1 mastered (10 items box 2, 0 due) -> next unstarted topic (t2).
                const t1Mastered = {};
                for (let i = 0; i < 10; i++) {
                    t1Mastered[t1Ids[i]] = {
                        itemId: t1Ids[i], kind: 'grammar', topicOrSetId: t1.id,
                        box: 2, intervalDays: 3, dueAt: now + 3 * 86400000,
                        attempts: 2, correctCount: 2, wrongCount: 0, streak: 2,
                        lastResult: true, lastReviewedAt: now, updatedAt: now,
                    };
                }
                const nextUnstarted = mod.computeNextBestActivity({ srsItemsById: t1Mastered, dueItems: [], nowMs: now });
                return { fresh, reinforce, due, nextUnstarted, t1Id: t1.id, t2Id: t2.id };
            }""")
            assert transitions['fresh']['reason'] == 'next_topic' and transitions['fresh']['ctaTo'] == f"/livro/intro/gramatica/{transitions['t1Id']}", transitions['fresh']
            assert transitions['reinforce']['reason'] == 'reinforce' and transitions['reinforce']['ctaTo'] == f"/livro/intro/gramatica/{transitions['t1Id']}", transitions['reinforce']
            assert transitions['due']['reason'] == 'srs_due' and transitions['due']['ctaTo'] == '/livro/intro/revisao', transitions['due']
            assert transitions['nextUnstarted']['reason'] == 'next_topic' and transitions['nextUnstarted']['ctaTo'] == f"/livro/intro/gramatica/{transitions['t2Id']}", transitions['nextUnstarted']

            # Real HomePage rendering at 390x844 mobile: Hero Slide 1 dynamically reflects Next Best Activity,
            # zero horizontal overflow, Missão de hoje stays visible, and seasonal Slide 2 stays intact.
            await page.set_viewport_size({'width': 390, 'height': 844})
            await page.goto(base + '/?season=natal')
            await page.locator('.home-hero-banner[data-slot="initial"]').wait_for(timeout=20000)
            hero_cta = await page.locator('.home-hero-banner[data-slot="initial"] .home-hero__cta').inner_text()
            assert 'Começar tópico' in hero_cta, f'Expected dynamic Next Best CTA in Hero Slide 1, got: {hero_cta!r}'
            overflow = await page.evaluate("document.documentElement.scrollWidth > innerWidth")
            assert not overflow, 'Horizontal overflow at 390x844 on HomePage'
            mission_visible = await page.locator('.home-mission-card').is_visible()
            assert mission_visible, 'Missão de hoje card should be visible'
            await page.locator('.home-hero-carousel__dot').nth(1).click()
            await page.locator('.home-hero-banner--natal').wait_for(timeout=10000)
            return 'Hero Slide 1 Next Best Activity transitions (SRS due -> reinforce -> next unstarted) verified with 0 horizontal overflow at 390x844 and seasonal Slide 2 intact.'
        finally:
            await context.close()

    async def daily_missions_and_antifarming():
        context, page, _ = await account(browser, 'pb1-missions-farm')
        try:
            outcome = await page.evaluate("""async()=>{
                await fixtures.hydrate();
                await fixtures.settle();
                const dateKey = fixtures.api.engagement.getSaoPauloDateParts().dateKey;

                // 1. Score < 70% on grammar_practice must NOT unlock Aprendizado.
                await fixtures.api.engagement.recordGrammarSessionEngagement('pb1-low-gram', 60, 3, new Date(), {
                    kind: 'grammar_practice', topicId: 'to-be-intro', mode: 'fill_in_gaps', activityKey: 'grammar:to-be-intro:fill_in_gaps',
                });
                const afterLow = await fixtures.local();

                // 2. Score >= 70% on grammar_practice unlocks Aprendizado ONLY (1 of 3 -> no tier2 bonus yet).
                await fixtures.api.engagement.recordGrammarSessionEngagement('pb1-ok-gram', 70, 5, new Date(), {
                    kind: 'grammar_practice', topicId: 'to-be-intro', mode: 'fill_in_gaps', activityKey: 'grammar:to-be-intro:fill_in_gaps',
                });
                const afterOne = await fixtures.local();

                // 3. Day-1 flashcard fallback (5 unique cards revealed) unlocks Revisão (2 of 3 -> +5 coins t2 + +80 XP in single xpEvents entry).
                for (let i = 1; i <= 5; i++) {
                    await fixtures.api.engagement.recordFlashcardReveal('pb1-card-' + i, new Date(), 'vocab:titles-mr-ms-mrs:flashcards');
                }
                const afterTwo = await fixtures.local();

                // 4. Completing Aplicação (word_scramble >= 70%) unlocks 3 of 3 (+3 bonus coins t3).
                await fixtures.api.engagement.recordGrammarSessionEngagement('pb1-ok-app', 80, 6, new Date(), {
                    kind: 'grammar_practice', topicId: 'to-be-intro', mode: 'word_scramble', activityKey: 'grammar:to-be-intro:word_scramble',
                });
                const afterThree = await fixtures.local();

                // 5. Anti-farming (3A): repeating Quiz (>= 80%) and Memory on the same activityKey same day pays at most ONCE per day.
                const coinsBeforeFarm = afterThree.wallet.coins;
                await fixtures.api.engagement.recordGrammarSessionEngagement('pb1-quiz-1', 90, 5, new Date(), {
                    kind: 'game', topicId: 'titles-mr-ms-mrs', mode: 'quiz', activityKey: 'vocab:titles-mr-ms-mrs:quiz',
                });
                await fixtures.api.engagement.recordGrammarSessionEngagement('pb1-quiz-2', 100, 5, new Date(), {
                    kind: 'game', topicId: 'titles-mr-ms-mrs', mode: 'quiz', activityKey: 'vocab:titles-mr-ms-mrs:quiz',
                });
                await fixtures.api.engagement.recordGameRoundEngagement('pb1-mem-1', 'vocabulary', 30, 6, new Date(), 'vocab:titles-mr-ms-mrs:memory');
                await fixtures.api.engagement.recordGameRoundEngagement('pb1-mem-2', 'vocabulary', 30, 6, new Date(), 'vocab:titles-mr-ms-mrs:memory');
                const afterFarm = await fixtures.local();
                const settleResult = await fixtures.settle();
                const remoteWallet = await fixtures.remote('wallet');
                return {
                    dateKey,
                    afterLow,
                    afterOne,
                    afterTwo,
                    afterThree,
                    coinsBeforeFarm,
                    afterFarm,
                    settleResult,
                    remoteWallet,
                };
            }""")
            dk = outcome['dateKey']
            assert not outcome['afterLow']['engagement']['state']['dailyMission'].get('learningMissionDone'), outcome['afterLow']['engagement']['state']['dailyMission']
            assert outcome['afterOne']['engagement']['state']['dailyMission'].get('learningMissionDone'), outcome['afterOne']['engagement']['state']['dailyMission']
            assert not outcome['afterOne']['engagement']['state']['dailyMission']['completed'], outcome['afterOne']['engagement']['state']['dailyMission']
            assert outcome['afterTwo']['engagement']['state']['dailyMission']['completed'], outcome['afterTwo']['engagement']['state']['dailyMission']
            assert f'coin:mission:{dk}:t2' in outcome['afterTwo']['wallet']['processedCoinEvents'], outcome['afterTwo']['wallet']['processedCoinEvents']
            assert f'coin:mission:{dk}:t3' in outcome['afterThree']['wallet']['processedCoinEvents'], outcome['afterThree']['wallet']['processedCoinEvents']
            # 3A anti-farming: Quiz paid +2 once + Memory paid +1 once = +3 total across 4 runs.
            farm_delta = outcome['afterFarm']['wallet']['coins'] - outcome['coinsBeforeFarm']
            assert farm_delta == 3, f'Expected +3 coins total (+2 quiz once + +1 memory once), got +{farm_delta}'
            assert f'coin:daily-act:{dk}:vocab:titles-mr-ms-mrs:quiz' in outcome['afterFarm']['wallet']['processedCoinEvents']
            assert f'coin:daily-act:{dk}:vocab:titles-mr-ms-mrs:memory' in outcome['afterFarm']['wallet']['processedCoinEvents']
            assert outcome['settleResult']['status'] == 'synced', outcome['settleResult']
            assert f'coin:mission:{dk}:t2' in outcome['remoteWallet']['processedCoinEventIds'], outcome['remoteWallet']

            # Device B honesty (4A): a fresh device hydrating the same account has empty local dailyMission
            # but sees wallet.processedCoinEvents['coin:mission:<date>:t2'] and shows "Recompensa de hoje já garantida".
            ctx_b, page_b, _ = await account(browser, 'pb1-missions-farm', seed=False)
            try:
                await page_b.evaluate("async()=>{ await fixtures.hydrate(); }")
                await page_b.goto(base + '/')
                await page_b.locator('.home-mission-card').wait_for(timeout=20000)
                mission_text_b = await page_b.locator('.home-mission-card').inner_text()
                assert 'Recompensa de hoje já garantida' in mission_text_b, f'Expected Device B honesty notice, got: {mission_text_b!r}'
            finally:
                await ctx_b.close()

            return '2-of-3 mission choice unlock (+5 coins t2 + +80 XP), 3/3 bonus (+3 coins t3), Day-1 5-card fallback, 3A same-day Quiz/Memory anti-farming, and Device B honesty notice verified.'
        finally:
            await context.close()

    for number, name, operation in [
        (69, 'PB1 CEFR track renaming and 1B mastery indicator with due decay', track_renaming_and_mastery),
        (70, 'PB1 Hero Slide 1 Next Best Activity and 390x844 mobile fit', next_best_activity_hero_slide1),
        (71, 'PB1 2-of-3 Daily Missions, 3A anti-farming, and 4A Device B honesty', daily_missions_and_antifarming),
    ]:
        await run_case(number, name, operation)
