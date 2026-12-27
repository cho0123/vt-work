/**
 * 보강(미룬 수업) 연결 판정 — 한 곳.
 *
 * 연결은 두 가지로 표현된다.
 *   1) 보강 문서의 `relatedScheduleId` = 원본(미룬 수업) 문서번호 — 정확하다.
 *   2) 보강 문서의 `memo` = `보강(원본날짜)` — 옛 데이터·연결이 끊긴 데이터용.
 *
 * ⚠️ 2) 가 필요한 이유: 보강 수업을 저장·이동할 때마다 `relatedScheduleId` 가
 *    비워져 왔다(운영 사본 실측 30건 전부 null). 그래서 메모도 같이 본다.
 *
 * ⚠️ 원본의 상태 플래그(`reschedule_assigned`)만 믿으면 안 된다.
 *    보강이 멀쩡히 남아 있어도 다른 문서를 지우면서 `reschedule` 로 되돌아가는 일이 있다.
 *    "보강이 실제로 있는가" 는 항상 스케쥴 문서로 판정한다.
 */

export const makeupMemoFor = (date) => `보강(${date})`;

const MEMO_PREFIX = '보강(';

/**
 * 스케쥴 전체에서 "어떤 결석에 보강이 이미 잡혀 있는가" 를 빠르게 묻기 위한 색인.
 * 한 번 만들어 여러 원본을 물어본다(원본 수 × 전체 스케쥴 훑기를 피한다).
 *
 * @param schedules 스케쥴 문서 배열(세션 전체 구독분을 그대로 넘기면 된다)
 * @param exceptId  제외할 문서번호(지우는 중인 문서 등)
 */
export const buildMakeupIndex = (schedules, exceptId = null) => {
    const memoKeys = new Set(); // `${studentId}|보강(날짜)`
    const relIds = new Set(); // relatedScheduleId

    for (const s of schedules || []) {
        if (!s) continue;
        if (exceptId && s.id === exceptId) continue;
        if (s.relatedScheduleId) relIds.add(s.relatedScheduleId);
        if (s.studentId && typeof s.memo === 'string' && s.memo.startsWith(MEMO_PREFIX)) {
            memoKeys.add(`${s.studentId}|${s.memo}`);
        }
    }

    return {
        /** original(미룬 수업 문서)에 대한 보강이 이미 있는가 */
        has: (original) => {
            if (!original) return false;
            if (original.id && relIds.has(original.id)) return true;
            if (!original.studentId || !original.date) return false;
            return memoKeys.has(`${original.studentId}|${makeupMemoFor(original.date)}`);
        },
    };
};

/** 한 건만 물어볼 때 */
export const hasMakeupFor = (schedules, original, exceptId = null) =>
    buildMakeupIndex(schedules, exceptId).has(original);
