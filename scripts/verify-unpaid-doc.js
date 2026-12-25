/**
 * 미결제 내역 출력 — 문서 값이 화면 값과 같은지 대조한다.
 *
 *   npm run verify-unpaid-doc                     # backup/ 최신 백업 파일 (읽기 0건)
 *   npm run verify-unpaid-doc -- --file=<파일>
 *   npm run verify-unpaid-doc -- --db             # 개발DB 직접 읽기 (약 3,000건)
 *   npm run verify-unpaid-doc -- --html=<파일>    # 만들어진 문서 HTML 을 파일로 저장
 *   npm run verify-unpaid-doc -- --mask           # 이름을 성만 (성○○)
 *
 * ⚠️ 로직을 여기에 다시 타이핑하지 않는다. `src/App.jsx` 에서 블록 본문을 **잘라**
 *    `new Function` 으로 실행한다 (2026-09-28 회차 정규식 오진 사례).
 *    그래서 화면이 쓰는 그 코드와 같은 코드를 대조하게 된다.
 *
 * 대조 기준(= 화면):
 *   · 미결제 칩 / 전체 내역 줄 : `cycleAmountFor(학생, 청구일) ?? item.amount`
 *   · 전체 내역 합계           : 그 값들의 합
 *   문서의 줄 금액·학생별 소계·전체 합계가 여기에 맞아야 한다.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

import { cycleAmountsOf } from '../src/domain/cycleAmount.js';
import { rotationBufferDate } from '../src/domain/rotation.js';
import { isFreeExtra } from '../src/domain/freeExtra.js';
import { formatDateLocal, getDaysPassed } from '../src/utils/date.js';
import { buildUnpaidListHtml } from '../src/utils/unpaidListDoc.js';
import { newestBackupFile, loadAcademyFile } from './lib/briefingData.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APP_SRC = fs.readFileSync(path.join(ROOT, 'src/App.jsx'), 'utf8');

const arg = (name) => {
    const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : null;
};
const has = (name) => process.argv.slice(2).includes(`--${name}`);

let pass = 0;
let fail = 0;
function eq(name, got, want) {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    if (ok) pass += 1;
    else fail += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `\n        기대 ${JSON.stringify(want)}\n        실제 ${JSON.stringify(got)}`}`);
}

// ── App.jsx 에서 블록 본문을 잘라 오기 ────────────────────────────────────────
/** `const NAME = ...` 선언의 '=' 다음부터 짝이 맞는 괄호 끝까지를 그대로 돌려준다. */
function cutDecl(name) {
    const at = APP_SRC.indexOf(`\n    const ${name} = `);
    if (at < 0) throw new Error(`App.jsx 에서 ${name} 선언을 못 찾았습니다.`);
    let i = APP_SRC.indexOf('=', at) + 1;
    // 선언 끝 = 중괄호·괄호 깊이가 0 으로 돌아온 뒤의 첫 세미콜론
    let depth = 0;
    const start = i;
    for (; i < APP_SRC.length; i += 1) {
        const c = APP_SRC[i];
        if (c === '{' || c === '(' || c === '[') depth += 1;
        else if (c === '}' || c === ')' || c === ']') depth -= 1;
        else if (c === ';' && depth === 0) break;
    }
    return APP_SRC.slice(start, i).trim();
}

/** 잘라 온 식을 주어진 바깥 변수들과 함께 실행한다. */
function evalWith(expr, scope) {
    const keys = Object.keys(scope);
    // useMemo(fn, deps) 는 fn 을 바로 부르는 것과 같다(값이 필요할 뿐이다).
    const src = `const useMemo = (fn) => fn(); return (${expr});`;
    // eslint-disable-next-line no-new-func
    return new Function(...keys, src)(...keys.map((k) => scope[k]));
}

// ── 데이터 ───────────────────────────────────────────────────────────────────
async function loadData() {
    if (has('db')) {
        const { initDb, DEV_PROJECTS, DEV_KEY } = await import('./lib/common.js');
        const { db, projectId } = initDb(DEV_KEY);
        if (!DEV_PROJECTS[DEV_KEY] || projectId !== DEV_PROJECTS[DEV_KEY]) {
            throw new Error(`개발 프로젝트가 아닙니다(${projectId}). 운영에는 붙지 않습니다.`);
        }
        console.log(`(개발 프로젝트 ${projectId} 에서 읽습니다)`);
        const [stSnap, scSnap] = await Promise.all([
            db.collection('students').get(),
            db.collection('schedules').get(),
        ]);
        return {
            students: stSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
            schedules: scSnap.docs.map((d) => ({ id: d.id, ...d.data() })),
            source: `개발DB 직접 읽기 (${stSnap.size + scSnap.size}건)`,
        };
    }
    const file = arg('file') || newestBackupFile();
    if (!file) throw new Error('백업 파일이 없습니다. --file= 로 지정하거나 --db 를 쓰세요.');
    const d = loadAcademyFile(file);
    return { students: d.students, schedules: d.schedules, source: d.source };
}

const maskName = (n) => {
    const s = String(n || '');
    return s.length > 1 ? s[0] + '○'.repeat(s.length - 1) : s;
};

async function main() {
    const data = await loadData();
    console.log(`자료: ${data.source}`);
    console.log(`학생 ${data.students.length}명 · 수업 ${data.schedules.length}건\n`);

    const students = data.students;
    const attSchedules = data.schedules;

    // ── App.jsx 의 실제 블록들 ──────────────────────────────────────────────
    const moneySchedsByStudent = evalWith(cutDecl('moneySchedsByStudent'), {
        attSchedules,
        formatDateLocal,
        isFreeExtra,
    });
    const cycleAmountCache = evalWith(cutDecl('cycleAmountCache'), {
        students,
        moneySchedsByStudent,
        rotationBufferDate,
        formatDateLocal,
        cycleAmountsOf,
    });
    const cycleInfoFor = evalWith(cutDecl('cycleInfoFor'), { cycleAmountCache });
    const cycleAmountFor = evalWith(cutDecl('cycleAmountFor'), { cycleAmountCache });

    // 문서를 만드는 그 핸들러를 그대로 실행하고, 넘기는 값을 가로챈다.
    let payload = null;
    let alerted = null;
    const handlePrintUnpaidList = evalWith(cutDecl('handlePrintUnpaidList'), {
        students,
        cycleInfoFor,
        getDaysPassed,
        formatDateLocal,
        printUnpaidListPdf: (p) => {
            payload = p;
        },
        alert: (m) => {
            alerted = m;
        },
    });
    handlePrintUnpaidList();

    if (!payload) {
        console.log(`문서가 만들어지지 않았습니다: ${alerted || '(알림 없음)'}`);
        process.exit(fail > 0 ? 1 : 0);
    }

    // ── 화면 기준 값(미결제 칩·전체 내역 줄과 같은 식) ───────────────────────
    const screen = new Map(); // 이름 -> { items: Map(청구일 -> 금액), sum, count }
    for (const st of students) {
        const items = (st.unpaidList || []).filter((u) => u.targetDate);
        if (items.length === 0) continue;
        const m = new Map();
        let sum = 0;
        for (const u of items) {
            const amt = cycleAmountFor(st, u.targetDate) ?? Number(u.amount || 0);
            m.set(String(u.targetDate).replace(/\./g, '-'), amt);
            sum += Number(amt || 0);
        }
        screen.set(st.id, { name: st.name, items: m, sum, count: items.length });
    }

    // ── 대조 ────────────────────────────────────────────────────────────────
    eq('미결제 학생 수가 화면과 같다', payload.students.length, screen.size);

    const docByName = new Map(payload.students.map((s) => [s.name, s]));
    const screenByName = new Map([...screen.values()].map((s) => [s.name, s]));
    eq(
        '문서에 실린 학생이 화면 기준 학생과 같다',
        [...docByName.keys()].sort(),
        [...screenByName.keys()].sort()
    );

    let rowMismatch = [];
    let subMismatch = [];
    let countMismatch = [];
    for (const [name, s] of screenByName) {
        const d = docByName.get(name);
        if (!d) continue;
        if (d.items.length !== s.count) countMismatch.push(name);
        if (Number(d.subtotal) !== Number(s.sum)) subMismatch.push(`${name} 문서 ${d.subtotal} / 화면 ${s.sum}`);
        for (const it of d.items) {
            const want = s.items.get(it.targetDate);
            if (want === undefined || Number(it.amount) !== Number(want)) {
                rowMismatch.push(`${name} ${it.targetDate} 문서 ${it.amount} / 화면 ${want}`);
            }
        }
    }
    eq('청구 건수가 화면과 같다', countMismatch, []);
    eq('줄마다 금액이 화면 미결제 칩과 같다', rowMismatch, []);
    eq('학생별 소계 = 그 학생 청구 금액의 합', subMismatch, []);

    const docTotal = payload.students.reduce((a, s) => a + Number(s.subtotal || 0), 0);
    const screenTotal = [...screen.values()].reduce((a, s) => a + s.sum, 0);
    eq('전체 합계 = 화면 금액의 총합', docTotal, screenTotal);

    const docCount = payload.students.reduce((a, s) => a + s.items.length, 0);
    const screenCount = [...screen.values()].reduce((a, s) => a + s.count, 0);
    eq('전체 청구 건수', docCount, screenCount);

    // 정렬: 가장 오래된 미결제가 있는 학생부터
    const oldest = payload.students.map((s) => s.oldest);
    eq('가장 오래된 미결제가 있는 학생부터 정렬', [...oldest].sort(), oldest);
    const itemsSorted = payload.students.every((s) => {
        const d = s.items.map((i) => i.targetDate);
        return JSON.stringify(d) === JSON.stringify([...d].sort());
    });
    eq('학생 안에서도 청구일 오름차순', itemsSorted, true);

    // 개인정보가 섞이지 않았는지 — 문서에 넘기는 값에는 이름·청구일·금액·회차만 있다
    const keys = new Set();
    payload.students.forEach((s) => {
        Object.keys(s).forEach((k) => keys.add(k));
        s.items.forEach((i) => Object.keys(i).forEach((k) => keys.add(`item.${k}`)));
    });
    eq(
        '문서에 넘기는 항목 (연락처·계좌 없음)',
        [...keys].sort(),
        ['item.amount', 'item.cycle', 'item.daysPassed', 'item.targetDate', 'items', 'name', 'oldest', 'subtotal']
    );

    // HTML 이 실제로 그 숫자를 찍는지
    const html = buildUnpaidListHtml({ ...payload, fileName: '미결제 내역' });
    eq('HTML 에 전체 합계가 찍힌다', html.includes(docTotal.toLocaleString('ko-KR')), true);
    eq('HTML 에 머리줄 반복 규칙이 있다', html.includes('display: table-header-group'), true);
    eq('HTML 에 학생 묶음 안 잘림 규칙이 있다', html.includes('break-inside: avoid'), true);

    // ── 사람이 보는 요약 ────────────────────────────────────────────────────
    console.log('');
    console.log(`미결제 학생 ${payload.students.length}명 · 청구 ${docCount}건 · 합계 ${docTotal.toLocaleString('ko-KR')}원`);
    console.log('');
    for (const s of payload.students) {
        const nm = has('mask') ? maskName(s.name) : s.name;
        console.log(`  ${nm} (${s.items.length}건) — 소계 ${Number(s.subtotal).toLocaleString('ko-KR')}원`);
        for (const i of s.items) {
            const age = i.daysPassed > 0 ? `${i.daysPassed}일` : i.daysPassed === 0 ? '당일' : `${-i.daysPassed}일 후`;
            console.log(`      ${i.targetDate}  ${String(i.cycle).padEnd(14)} ${Number(i.amount).toLocaleString('ko-KR').padStart(11)}원  ${age}`);
        }
    }

    const htmlOut = arg('html');
    if (htmlOut) {
        const masked = has('mask')
            ? buildUnpaidListHtml({
                  ...payload,
                  students: payload.students.map((s) => ({ ...s, name: maskName(s.name) })),
                  fileName: '미결제 내역',
              })
            : html;
        fs.writeFileSync(htmlOut, masked, 'utf8');
        console.log(`\nHTML 저장: ${htmlOut}`);
    }

    console.log(`\n${pass} PASS / ${fail} FAIL`);
    process.exit(fail > 0 ? 1 : 0);
}

main().catch((e) => {
    console.error(e);
    process.exit(1);
});
