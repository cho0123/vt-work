/**
 * 아침 브리핑을 **화면에만** 찍어 본다. 카카오로 보내지 않는다.
 *
 *   npm run briefing-preview                      backup/ 의 최신 백업 파일로 (읽기 0건)
 *   npm run briefing-preview -- --file=<백업.json>   그 파일로
 *   npm run briefing-preview -- --date=2026-07-15
 *   npm run briefing-preview -- --mask            학생 이름을 성만 남긴다(공유용)
 *   npm run briefing-preview -- --db              개발DB 에서 직접 읽는다 (약 4,500건!)
 *   npm run briefing-preview -- --db --save=backup/dev-dump.json   읽은 것을 파일로 떠 둔다
 *   npm run briefing-preview -- --no-todo         짱구 ToDo 조회를 건너뛴다
 *
 * ⚠️ **기본은 파일 입력이다.** 한 번 확인에 4,500건을 읽는 바람에 개발DB 하루 읽기
 *    한도를 실제로 날린 적이 있다(2026-12-19). DB 직접 읽기는 `--db` 일 때만 한다.
 * ⚠️ `--db` 는 **개발 프로젝트에만** 붙는다. 운영 키면 즉시 멈춘다.
 * ⚠️ 읽기만 한다. 아무것도 쓰지 않는다(발송 기록·토큰도 건드리지 않는다).
 *
 * 쓰는 계산은 전부 웹앱과 같은 함수다 — src/domain/briefing.js 한 벌.
 */
import fs from 'fs';
import { readTodos } from '../netlify/functions/_lib/readData.js';
import { loadAcademyFile, resolveAcademyFile } from './lib/briefingData.js';
import { buildBriefing, finalizeMessages, kstDateString, BRIEFING_CONFIG } from '../src/domain/briefing.js';

const args = process.argv.slice(2);
const argOf = (name) => args.find((x) => x.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const argDate = argOf('date');
const mask = args.includes('--mask');
const noTodo = args.includes('--no-todo');
const useDb = args.includes('--db');
const saveTo = argOf('save');

let academy;
let app = null;
let where;
const t0 = Date.now();
if (useDb) {
    // 개발DB 직접 읽기 — 약 4,500건. 되도록 --save 로 떠 두고 다음부터는 파일로 쓰자.
    const { initializeApp, cert } = await import('firebase-admin/app');
    const { getFirestore } = await import('firebase-admin/firestore');
    const { loadKey, PROD_PROJECT_ID, DEV_KEY, DEV_PROJECT_ID } = await import('./lib/common.js');
    const { readAcademy } = await import('../netlify/functions/_lib/readData.js');
    const key = loadKey(DEV_KEY);
    if (key.project_id === PROD_PROJECT_ID || key.project_id !== DEV_PROJECT_ID) {
        console.error(`[중단] 등록된 개발 프로젝트가 아닙니다: ${key.project_id}`);
        process.exit(1);
    }
    app = initializeApp({ credential: cert(key) }, 'briefing-preview');
    academy = await readAcademy(getFirestore(app));
    where = `${key.project_id} (개발DB 직접 읽기)`;
} else {
    const file = resolveAcademyFile(argOf('file'));
    academy = loadAcademyFile(file);
    where = `${academy.source} · 읽기 0건`;
}
const { todos, warning } = noTodo ? { todos: [], warning: null } : await readTodos();
const readMs = Date.now() - t0;

if (saveTo) {
    if (!useDb) {
        console.error('[중단] --save 는 --db 와 함께 쓰세요(파일에서 읽은 것을 다시 파일로 쓸 이유가 없습니다).');
        process.exit(1);
    }
    // 백업 파일과 같은 모양으로 떠 둔다 → 다음부터 --file 로 쓰면 읽기 0건.
    const docs = [
        ...academy.students.map(({ id, ...data }) => ({ path: `students/${id}`, data })),
        ...academy.payments.map(({ id, studentId, ...data }) => ({ path: `students/${studentId}/payments/${id}`, data })),
        ...academy.schedules.map(({ id, ...data }) => ({ path: `schedules/${id}`, data })),
        ...academy.cancellations.map(({ id, ...data }) => ({ path: `schedule_cancellations/${id}`, data })),
        ...academy.consultations.map(({ id, ...data }) => ({ path: `consultations/${id}`, data })),
    ];
    fs.writeFileSync(
        saveTo,
        JSON.stringify({ exportedAt: new Date().toISOString(), projectId: '개발DB 사본', docCount: docs.length, docs }, null, 2),
        'utf8',
    );
    console.log(`저장: ${saveTo} 에 ${docs.length}건 — 다음부터 --file=${saveTo} 로 쓰면 읽기 0건입니다.`);
}

const today = argDate || kstDateString();
console.log(`\n데이터: ${where}  ·  기준일: ${today}\n`);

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

const bodies = brief.messages.slice();
if (warning) bodies[bodies.length - 1] += `\n\n⚠️ ${warning}`;
const text = bodies.join('\n\n');
const messages = finalizeMessages(bodies);

const LIMIT = BRIEFING_CONFIG.KAKAO_TEXT_LIMIT;
bodies.forEach((m, i) => {
    console.log('─'.repeat(52));
    console.log(`${i + 1}건째 (${m.length}자${m.length > LIMIT ? ` — ${LIMIT}자가 넘어 나눠 보냅니다` : ''})`);
    console.log('─'.repeat(52));
    console.log(m);
});
console.log('─'.repeat(52));

console.log(`\n■ 실제로 보내는 건수 ${messages.length} (한 건 최대 ${LIMIT}자)`);
messages.forEach((m, i) => {
    const over = m.length > LIMIT ? '  ⛔ 초과!' : '';
    console.log(`  ${i + 1}) ${String(m.length).padStart(3)}자${over}`);
});

console.log(`\n■ 집계 ${JSON.stringify(brief.counts)}`);
console.log(
    `■ 읽기 ${academy.reads}건 (학생 ${academy.students.length} · 스케쥴 ${academy.schedules.length} · 결제 ${academy.payments.length}` +
        ` · 취소 ${academy.cancellations.length} · 상담일지 ${academy.consultations.length})` +
        ` · 불러오기 ${readMs}ms · 계산 ${buildMs}ms · 본문 ${text.length}자 · 메시지 ${messages.length}건`,
);
if (warning) console.log(`■ ${warning}`);
console.log('\n(미리보기입니다 — 카카오로 보내지 않았고, 아무것도 쓰지 않았습니다)\n');
if (app) await app.delete();
