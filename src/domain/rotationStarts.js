// 학생 한 명의 '재등록 시점'(로테이션 사이클 시작일) 집합.
//
// 원래 App.jsx 안에 있던 함수를 **내용 그대로** 옮긴 것이다(2026-12-19).
// 옮긴 이유는 하나뿐이다 — 아침 브리핑(Netlify 예약 함수)도 화면과 **똑같은 판정**을
// 써야 하는데, App.jsx 는 React 를 끌고 들어와 서버에서 못 부른다.
// 계산식은 한 줄도 바뀌지 않았고, 화면은 이 파일을 import 해서 예전과 같은 값을 쓴다.
//
// ⚠️ 순수 함수다. DB·화면을 모르며, 넘겨준 목록만 본다.

import { formatDateLocal } from '../utils/date.js';
import { computeRequirement, findRotationStarts, resolveAnchorDate, rotationBufferDate, sortByDateTime } from './rotation.js';

/**
 * 학생 한 명의 로테이션 시작일(재등록 시점) 집합.
 *
 * 원래는 학생마다 전체 스케쥴(3,000건 이상)을 처음부터 훑었다. 학생관리 탭은 한 화면에
 * 30명이라 한 번 그릴 때마다 10만 번을 돌았고, 검색어를 한 글자 칠 때마다 그게 다시 돌았다.
 * 그래서 완료·결석 수업을 학생별로 미리 묶어둔 Map 을 받아 쓴다. 계산 내용은 그대로다.
 *
 * @param schedsByStudent  학생ID -> 완료·결석 수업 배열 (App 안에서 useMemo 로 만든다)
 */
export function rotationStartsFor(student, schedsByStudent) {
    const { reqM, reqV } = computeRequirement(student);
    if (reqM === 0 && reqV === 0) return new Set();

    // 전체 수강생 목록에서 '재등록 요망' 뱃지를 띄우기 위한 진성 신규 학생 판별(동기식)
    const isNewNoPayment =
        student.hasPayment === false || (student.hasPayment === undefined && student.lastDate <= student.firstDate);
    const anchorDate = resolveAnchorDate(student, isNewNoPayment, formatDateLocal);

    const bufferDateStr = rotationBufferDate(student.firstDate, formatDateLocal);
    const scheds = sortByDateTime((schedsByStudent.get(student.id) || []).filter((s) => s.date >= bufferDateStr));

    return findRotationStarts(scheds, { reqM, reqV, anchorDate, student });
}
