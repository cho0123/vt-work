// 무료 진행(차감 없음) 추가수업 — 판정을 한 곳에서만 한다.
//
// 학생을 무료로 봐주는 수업("나머지 수업")이다. 수업 기록·강사 노임은 그대로 남기고,
// **학생의 수강 횟수에서만 빼지 않는다.**
//
//   ○ 그대로 유지 : 일정 기록(학생 정보 포함), 보컬진행 강사 노임(1시간 30,000 / 30분 15,000)
//   ✕ 제외       : 회차(R1,R2…)·4회 사이클, 재등록 시점, 사이클 금액·청구/결제,
//                  월정산 청구, 학생 카드 진행 표시, 학생 선택 목록의 '그 주 잡힌 양',
//                  주간 요약·총매출 '진행' 금액, 아티스트 누적 count
//
// ⚠️ 필드가 없는 기존 일정은 '무료 아님'이다(`=== true` 로만 판정한다).
// ⚠️ 순수 함수다. DB·화면을 모른다.

/** 무료 진행(차감 없음) 수업인지. */
export const isFreeExtra = (sched) => sched?.isFreeExtra === true;

/**
 * 아티스트 누적 count 에 들어가는 수업인지 — '완료' 이고 '무료가 아닐' 때만.
 * (아티스트는 회차 대신 누적 count 로 청구하므로, count 증감이 곧 차감이다)
 */
export const countsForArtist = (status, free) => status === 'completed' && !free;

/**
 * 일정 저장/이동/삭제로 아티스트 count 를 얼마나 움직일지 (+1 / 0 / -1).
 *
 * 상태뿐 아니라 '무료' 전환도 함께 본다 — 이미 완료된 수업을 나중에 무료로 바꾸면 -1(복원),
 * 무료를 풀면 +1(차감). 같은 값으로 몇 번을 저장해도 0 이라 중복 차감이 생기지 않는다.
 *
 * @param prev { status, free } 저장 전 상태 (없던 일정이면 status '' / free false)
 * @param next { status, free } 저장 후 상태
 */
export const artistCountDelta = (prev, next) =>
    (countsForArtist(next?.status, !!next?.free) ? 1 : 0) - (countsForArtist(prev?.status, !!prev?.free) ? 1 : 0);
