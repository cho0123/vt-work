// 매일 아침 브리핑을 원장 카카오톡('나에게 보내기')으로 보낸다.
//
// 언제: 매일 **한국시간 오전 11시** = UTC 02:00 → cron "0 2 * * *"
//       (Netlify 공식 문서: "executed according to the UTC timezone")
//
// 외부에서 URL 로 못 부른다 — Netlify 공식 문서:
//   "Scheduled functions only run on their schedule for published deploys and,
//    similar to event-triggered functions, you can't invoke them directly with a URL."
//   손으로 돌리려면 Netlify UI → Functions → 이 함수 → 'Run now'.
//
// 이 함수가 **쓰는** 것은 두 가지뿐이다:
//   · agentSecrets/kakao  — 카카오 토큰(갱신될 때만)
//   · agentLogs/{날짜}    — 발송 기록 겸 '하루 한 번' 잠금
// 학생·스케쥴·결제 데이터는 **읽기만** 한다.

import { getDb } from './_lib/firebaseAdmin.js';
import { readAcademy, readTodos, MAX_READS } from './_lib/readData.js';
import { ensureAccessToken, sendAll } from './_lib/kakao.js';
import { buildBriefing, finalizeMessages, kstDateString } from '../../src/domain/briefing.js';

/**
 * 오늘 몫을 선점한다. 이미 '보냄' 으로 끝난 날이면 아무것도 하지 않는다.
 * 앞선 실행이 실패로 끝났으면 다시 시도하게 둔다(Run now 로 복구 가능).
 */
async function claimToday(db, today) {
    const ref = db.doc(`agentLogs/${today}`);
    const startedAt = new Date().toISOString();
    try {
        await ref.create({ date: today, status: 'running', startedAt, attempts: 1 });
        return { ref, proceed: true, note: '' };
    } catch (e) {
        if (e.code !== 6 && e.code !== 'already-exists') throw e; // 6 = ALREADY_EXISTS
        const snap = await ref.get();
        const prev = snap.data() || {};
        if (prev.status === 'sent') {
            return { ref, proceed: false, note: `이미 보냈습니다 (${prev.sentAt || '시각 미상'})` };
        }
        await ref.set({ status: 'running', startedAt, attempts: Number(prev.attempts || 1) + 1 }, { merge: true });
        return { ref, proceed: true, note: '앞선 실행이 끝맺지 못해 다시 시도합니다' };
    }
}

export default async () => {
    const t0 = Date.now();
    const today = kstDateString();
    const dryRun = process.env.VT_BRIEFING_DRY_RUN === '1';
    let ref = null;

    try {
        const { db, projectId } = getDb();
        const claim = await claimToday(db, today);
        ref = claim.ref;
        if (!claim.proceed) {
            console.log(`[브리핑] ${today} 건너뜀 — ${claim.note}`);
            return new Response(`skipped: ${claim.note}`, { status: 200 });
        }

        const academy = await readAcademy(db);
        const { todos, warning } = await readTodos();
        // 학원 데이터 + 잠금/토큰 문서 1건쯤. (cho-works 는 다른 프로젝트라 이 숫자에 안 들어간다)
        const reads = academy.reads + 1;
        if (reads > MAX_READS) {
            throw new Error(`읽기 ${reads}건 — 예산(${MAX_READS})을 넘었습니다. 데이터가 급증했는지 확인하세요.`);
        }

        const brief = buildBriefing({
            today,
            students: academy.students,
            schedules: academy.schedules,
            payments: academy.payments,
            todos,
            cancellations: academy.cancellations,
            consultations: academy.consultations,
        });
        // 메시지는 항상 2건(수업 / 재등록·할일). 할일을 못 읽었으면 2건째에 경고를 붙인다.
        const bodies = brief.messages.slice();
        if (warning) bodies[bodies.length - 1] += `\n\n⚠️ ${warning}`;
        const text = bodies.join('\n\n');
        const messages = finalizeMessages(bodies);

        let sent = 0;
        if (dryRun) {
            console.log(`[브리핑] DRY RUN — 발송하지 않습니다.\n${text}`);
        } else {
            const { accessToken, refreshed, rotated } = await ensureAccessToken(db);
            console.log(`[브리핑] 토큰 ${refreshed ? '갱신함' : '재사용'}${rotated ? ' · 리프레시 토큰 교체됨' : ''}`);
            sent = await sendAll(accessToken, messages);
        }

        await ref.set(
            {
                status: dryRun ? 'dry-run' : 'sent',
                sentAt: new Date().toISOString(),
                projectId,
                messageCount: messages.length,
                sentCount: sent,
                textLength: text.length,
                reads,
                counts: brief.counts,
                elapsedMs: Date.now() - t0,
                readWarning: warning || null,
                error: null,
            },
            { merge: true },
        );

        console.log(`[브리핑] ${today} 완료 — ${messages.length}건 · 읽기 ${reads} · ${Date.now() - t0}ms`);
        return new Response('ok', { status: 200 });
    } catch (e) {
        console.error('[브리핑] 실패:', e);
        if (ref) {
            await ref
                .set({ status: 'failed', error: String(e.message || e), failedAt: new Date().toISOString() }, { merge: true })
                .catch(() => {});
        }
        return new Response(`error: ${e.message || e}`, { status: 500 });
    }
};

// 한국시간 오전 11시 = UTC 02:00.
// ⚠️ netlify.toml 의 [functions."daily-briefing"] schedule 과 **같은 값**으로 유지할 것.
export const config = {
    schedule: '0 2 * * *',
};
