/**
 * 브리핑의 '오늘 일정' 목록이 **스케쥴 화면과 같은지** 전수 대조한다.
 *   npm run verify-briefing-days
 *
 * 왜: 브리핑은 수업뿐 아니라 개인일정(상담·병원 등)과 고정(반복) 개인일정도 보여준다.
 * 고정일정은 "그날 걸리는가"를 반복 규칙·적용 기간·취소·중복으로 판정해야 하는데,
 * 그 판정이 화면(ScheduleTab)과 어긋나면 브리핑에만 있거나 브리핑에만 빠지는 일정이 생긴다.
 *
 * 어떻게: 화면 쪽 판정을 **ScheduleTab.jsx 소스에서 그대로 잘라 실행**한다.
 * (검증 스크립트에 로직을 다시 타이핑하면 '제대로 된 사본'을 시험하게 되어 오진한다 —
 *  CLAUDE.md 2026-09-28 회차 정규식 사례)
 *
 * 데이터: 운영 백업 파일(backup/prod-*.json) 중 가장 최신 것. **DB 에 붙지 않는다.**
 * 덤으로 그 데이터로 날마다 브리핑을 만들어 카카오 200자 상한도 함께 확인한다.
 */
import fs from 'fs';
import path from 'path';
import { BACKUP_DIR, ROOT } from './lib/common.js';
import { fixedScheduleOccursOn, fixedOriginalDateOn } from '../src/domain/fixedRecurrence.js';
import { visibleSchedulesOn, buildBriefing, splitMessages, BRIEFING_CONFIG } from '../src/domain/briefing.js';

const files = fs.readdirSync(BACKUP_DIR).filter((f) => /^prod-.*\.json$/.test(f)).sort();
if (!files.length) {
    console.error('🛑 backup/prod-*.json 이 없습니다. npm run backup 으로 받은 뒤 다시 실행하세요.');
    process.exit(1);
}
const file = files[files.length - 1];
const raw = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, file), 'utf8'));
const pick = (re, i) => raw.docs.filter((d) => re.test(d.path)).map((d) => ({ id: d.path.split('/')[i], ...d.data }));
const schedules = pick(/^schedules\/[^/]+$/, 1);
const cancellations = pick(/^schedule_cancellations\/[^/]+$/, 1);
const consultations = pick(/^consultations\/[^/]+$/, 1);
const students = pick(/^students\/[^/]+$/, 1);
const payments = raw.docs
    .filter((d) => /^students\/[^/]+\/payments\/[^/]+$/.test(d.path))
    .map((d) => ({ id: d.path.split('/')[3], studentId: d.path.split('/')[1], ...d.data }));

// ── 화면 쪽 판정을 소스에서 잘라 온다 ────────────────────────────
const src = fs.readFileSync(path.join(ROOT, 'src/components/ScheduleTab.jsx'), 'utf8');
const START = '        const placement = new Map();';
const END = '        return placement;';
const a = src.indexOf(START);
const b = src.indexOf(END, a);
if (a < 0 || b < 0) {
    console.error('🛑 ScheduleTab.jsx 에서 fixedPlacement 본문을 못 찾았습니다 (코드가 바뀌었나요?).');
    process.exit(1);
}
const screenPlacement = new Function(
    'weekDays', 'formatDateLocal', 'schedules', 'fixedSchedules',
    'fixedScheduleOccursOn', 'fixedOriginalDateOn', 'cancelledKeys', 'hours',
    src.slice(a, b) + END,
);

const isFixedDoc = (s) => s.isFixed === true || s.date === 'FIXED';
const fixedSchedules = schedules.filter(isFixedDoc);
const normalAll = schedules.filter((s) => !isFixedDoc(s));
// 키 모양은 ScheduleTab 의 cancelledKeys 와 같다.
const cancelledKeys = new Set(cancellations.map((c) => `${c.date}|${c.time}|${c.studentId}|${c.gridType || ''}`));
const hours = Array.from({ length: 12 }, (_, i) => i + 13); // ScheduleTab 과 같은 시간대
const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const same = (x, y) => x.size === y.size && [...x].every((v) => y.has(v));

const FROM = new Date(2025, 0, 1);
const TO = new Date(2027, 11, 31);
let days = 0;
let diff = 0;
let daysWithFixed = 0;
let over200 = 0;
let maxLen = 0;
let maxMsgs = 0;
let personalDays = 0;
let personalItems = 0;
const samples = [];

for (const d = new Date(FROM); d <= TO; d.setDate(d.getDate() + 1)) {
    const day = new Date(d);
    const date = fmt(day);
    days += 1;

    // 화면이 그 날 보여줄 것
    const placement = screenPlacement(
        [day], fmt, schedules, fixedSchedules,
        fixedScheduleOccursOn, fixedOriginalDateOn, cancelledKeys, hours,
    );
    const screenFixed = new Set();
    for (const g of ['master', 'vocal']) {
        const m = placement.get(`${date}|${g}`);
        if (m) for (const id of m.keys()) screenFixed.add(id);
    }
    const screenNormal = new Set(normalAll.filter((s) => s.date === date).map((s) => s.id));
    if (screenFixed.size) daysWithFixed += 1;

    // 브리핑이 그 날 보여줄 것
    const mine = visibleSchedulesOn({ date, schedules, cancellations });
    const mineFixed = new Set(mine.filter(isFixedDoc).map((s) => s.id));
    const mineNormal = new Set(mine.filter((s) => !isFixedDoc(s)).map((s) => s.id));

    if (!same(screenFixed, mineFixed) || !same(screenNormal, mineNormal)) {
        diff += 1;
        if (samples.length < 10) {
            samples.push(`${date}  화면 ${[...screenFixed].join(',') || '-'} / 브리핑 ${[...mineFixed].join(',') || '-'}`);
        }
    }

    // 덤 — 그 날 브리핑이 카카오 200자 상한을 넘지 않는가
    const brief = buildBriefing({ today: date, students, schedules, payments, cancellations, consultations });
    const msgs = splitMessages(brief.text);
    const longest = Math.max(...msgs.map((m) => m.length));
    if (longest > BRIEFING_CONFIG.KAKAO_TEXT_LIMIT) over200 += 1;
    maxLen = Math.max(maxLen, longest);
    maxMsgs = Math.max(maxMsgs, msgs.length);
    if (brief.counts.personal) {
        personalDays += 1;
        personalItems += brief.counts.personal;
    }
}

console.log(`백업 ${file} · ${days}일 대조 (2025-01-01 ~ 2027-12-31)`);
console.log(`  고정일정이 보이는 날 ${daysWithFixed}일 · 개인일정 있는 날 ${personalDays}일(총 ${personalItems}건)`);
console.log(`  ${diff === 0 ? '✅' : '❌'} 화면과 다른 날 ${diff}일`);
samples.forEach((s) => console.log('     ', s));
console.log(`  ${over200 === 0 ? '✅' : '❌'} 카카오 200자 초과 ${over200}건 · 최장 ${maxLen}자 · 최대 ${maxMsgs}건/일`);

process.exit(diff === 0 && over200 === 0 ? 0 : 1);
