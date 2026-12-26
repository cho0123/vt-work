/*
 * 전체 히스토리·출석부에서 **보여줄** 사이클을 고르는 규칙. 표시 전용 한 벌.
 *
 * 마스터와 보컬의 회차는 각자 센다(`rotation.js`). 그래서 마스터만 하고 보컬은 안 한 날이
 * 쌓이면 보컬 번호가 뒤처지고, 같은 날 두 칸이 다른 색·번호로 보인다
 * (운영 실측 2026-12-22: 배드빌런 서빈 17일 · 백대현 2일, 그 외 학생 0일).
 *
 * 그래서 **같은 날 마스터 수업이 있는 보컬 칸은 그 마스터의 사이클로 맞춰 보여준다.**
 * ⚠️ 화면만 바꾼다 — `getRotationInfo` 는 안 건드리므로 수강 내역서·재등록 판단·
 *    사이클 금액·월정산 정산서와 청구는 그대로다.
 *
 * 무료 진행 수업은 회차에 안 들어가므로 기준으로도 안 쓰고 맞추지도 않는다.
 */
import { isMasterSched } from './rotation.js';
import { isFreeExtra } from './freeExtra.js';

/**
 * 날짜 → 그 날 마스터 수업의 사이클 정보.
 * @param {Array} history 그 학생의 전체 수업(날짜순)
 * @param {(id: string) => object} getInfo 화면이 쓰는 회차 계산 함수 그대로
 */
export function buildMasterCycleByDate(history, getInfo) {
    const map = new Map();
    for (const s of history || []) {
        if (!isMasterSched(s, true) || isFreeExtra(s) || map.has(s.date)) continue;
        const info = getInfo(s.id);
        if (info && info.label) map.set(s.date, info);
    }
    return map;
}

/**
 * 보컬 칸에 보여줄 사이클.
 *
 * 같은 날 마스터가 있으면 **사이클 번호(R15)만** 그쪽에 맞추고,
 * '사이클 안에서 몇 번째'(-4) 는 **보컬 자기 것을 그대로** 둔다.
 * 뒤 번호까지 따라가면 그 보컬이 몇 회째 수업인지가 틀어진다.
 */
export function shownVocalCycle(sched, ownInfo, masterCycleByDate) {
    if (!sched || isFreeExtra(sched)) return ownInfo;
    const master = masterCycleByDate?.get(sched.date);
    if (!master || !ownInfo?.label || master.index === ownInfo.index) return ownInfo;
    return {
        ...ownInfo,
        index: master.index,
        label: String(ownInfo.label).replace(/^R\d+/, `R${master.index + 1}`),
    };
}
