/**
 * 아침 브리핑을 **화면에만** 찍어 본다. 카카오로 보내지 않는다.
 *
 *   npm run briefing-preview                 오늘(한국시간) 기준
 *   npm run briefing-preview -- --date=2026-07-15
 *   npm run briefing-preview -- --mask       학생 이름을 성만 남긴다(공유용)
 *   npm run briefing-preview -- --no-todo    짱구 ToDo 조회를 건너뛴다
 *
 * ⚠️ **개발 프로젝트에만** 붙는다. 운영 키면 즉시 멈춘다.
 * ⚠️ 읽기만 한다. 아무것도 쓰지 않는다(발송 기록·토큰도 건드리지 않는다).
 *
 * 쓰는 계산은 전부 웹앱과 같은 함수다 — src/domain/briefing.js 한 벌.
 */
import { initializeApp, cert } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { loadKey, PROD_PROJECT_ID, DEV_KEY, DEV_PROJECT_ID } from './lib/common.js';
import { readAcademy, readTodos } from '../netlify/functions/_lib/readData.js';
import { buildBriefing, splitMessages, kstDateString, BRIEFING_CONFIG } from '../src/domain/briefing.js';

const args = process.argv.slice(2);
const argDate = (args.find((a) => a.startsWith('--date=')) || '').slice(7);
const mask = args.includes('--mask');
const noTodo = args.includes('--no-todo');

const key = loadKey(DEV_KEY);
if (key.project_id === PROD_PROJECT_ID || key.project_id !== DEV_PROJECT_ID) {
    console.error(`🛑 등록된 개발 프로젝트가 아닙니다: ${key.project_id} — 중단합니다.`);
    process.exit(1);
}

const app = initializeApp({ credential: cert(key) }, 'briefing-preview');
const db = getFirestore(app);

const today = argDate || kstDateString();
console.log(`\n프로젝트: ${key.project_id} (개발)  ·  기준일: ${today}\n`);

const t0 = Date.now();
const academy = await readAcademy(db);
const { todos, warning } = noTodo ? { todos: [], warning: null } : await readTodos();
const readMs = Date.now() - t0;

// --mask: 학생 이름을 '김○' 처럼 성만 남긴다. 보고·공유용이고 실제 발송에는 안 쓴다.
const students = mask
    ? academy.students.map((s) => ({ ...s, name: maskName(s.name) }))
    : academy.students;
const schedules = mask
    ? academy.schedules.map((s) => ({ ...s, studentName: maskName(s.studentName) }))
    : academy.schedules;

function maskName(n) {
    if (!n) return n;
    const core = String(n).trim();
    return core.length <= 1 ? core : `${core[0]}○`;
}

const t1 = Date.now();
const brief = buildBriefing({
    today,
    students,
    schedules,
    payments: academy.payments,
    todos,
    cancellations: academy.cancellations,
    consultations: academy.consultations,
});
const buildMs = Date.now() - t1;

const text = warning ? `${brief.text}\n\n⚠️ ${warning}` : brief.text;
const messages = splitMessages(text);

console.log('─'.repeat(52));
console.log(text);
console.log('─'.repeat(52));

console.log(`\n■ 카카오 분할 (한 건 최대 ${BRIEFING_CONFIG.KAKAO_TEXT_LIMIT}자)`);
messages.forEach((m, i) => {
    const over = m.length > BRIEFING_CONFIG.KAKAO_TEXT_LIMIT ? '  ⛔ 초과!' : '';
    console.log(`  ${i + 1}) ${String(m.length).padStart(3)}자${over}`);
});

console.log(`\n■ 집계 ${JSON.stringify(brief.counts)}`);
console.log(
    `■ 읽기 ${academy.reads}건 (학생 ${academy.students.length} · 스케쥴 ${academy.schedules.length} · 결제 ${academy.payments.length}` +
        ` · 취소 ${academy.cancellations.length} · 상담일지 ${academy.consultations.length})` +
        ` · 조회 ${readMs}ms · 계산 ${buildMs}ms · 본문 ${text.length}자 · 메시지 ${messages.length}건`,
);
if (warning) console.log(`■ ${warning}`);
console.log('\n(미리보기입니다 — 카카오로 보내지 않았고, 아무것도 쓰지 않았습니다)\n');
await app.delete();
