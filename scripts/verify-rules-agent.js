/**
 * firestore.rules 를 **시뮬레이션**해서, 바뀐 규칙이 기존 접근을 건드리지 않는지 확인한다.
 *
 * 왜 필요한가: Firestore 규칙은 **권한이 더해지는(OR) 구조**다. 맨 아래
 * `match /{document=**} { allow read, write: if isAllowedUser(); }` 가 있는 한,
 * 위에 `allow read, write: if false;` 를 아무리 추가해도 **막히지 않는다.**
 * ("if a broader rule grants access, Security Rules grant access and ignore any
 *   more granular rules that might limit access" — Firebase 공식 문서)
 * 그래서 catch-all 쪽 조건까지 손봐야 했고, **기존 규칙을 고친 것**이므로
 * 문법 검사만으로 넘기면 안 된다. 여기서 main 규칙과 **나란히 돌려 대조**한다.
 *
 * 어떻게: Firebase Rules API 의 `projects/{id}:test` 로 **시뮬레이션만** 한다.
 *   · 규칙을 배포하지 않는다(릴리스를 건드리지 않는다).
 *   · 데이터를 읽거나 쓰지 않는다(Firestore 읽기 0건).
 *   · 개발 프로젝트 자격증명만 쓴다. 운영 키면 즉시 멈춘다.
 *
 * 실행:
 *   npm run verify-rules-agent                  main 규칙 vs 지금 규칙 대조 + 기대값 검사
 *   npm run verify-rules-agent -- --rules=<파일>  그 파일 하나만 검사
 *   npm run verify-rules-agent -- --base=<ref>   대조 상대 바꾸기 (기본 main)
 */
import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { GoogleAuth } from 'google-auth-library';
import { loadKey, ROOT, PROD_PROJECT_ID, DEV_KEY, DEV_PROJECT_ID } from './lib/common.js';

const args = process.argv.slice(2);
const argOf = (name) => args.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const onlyRules = argOf('rules');
const baseRef = argOf('base') || 'main';

const key = loadKey(DEV_KEY);
if (key.project_id === PROD_PROJECT_ID || key.project_id !== DEV_PROJECT_ID) {
    console.error(`🛑 등록된 개발 프로젝트가 아닙니다: ${key.project_id}`);
    process.exit(1);
}

/** 규칙의 허용 목록에 들어 있는 UID 2개. */
const OWNER_PROD = 'xA6nm0L4uBTyRBctRRNqzKND1oW2'; // 운영 원장
const OWNER_DEV = 'dLFgRjqJIzOdBjFBcozMvB36uAx1'; // 개발 계정
const ACCOUNTS = [
    ['원장(운영)', OWNER_PROD],
    ['원장(개발)', OWNER_DEV],
    ['다른 계정', 'someoneElseUid'],
    ['비로그인', null],
];

/**
 * 코드에서 실제로 쓰는 컬렉션 전부(하위 컬렉션 포함).
 *   · src/utils/backup.js 의 TOP_LEVEL_COLLECTIONS / VOTIZ_COLLECTIONS
 *   · grep 으로 훑은 collection()/doc() 호출
 * 새 컬렉션을 만들면 여기도 넣을 것.
 */
const PATHS = [
    // 학원
    'students/abc',
    'students/abc/payments/p1',
    'schedules/s1',
    'attendance/a1',
    'expenses/e1',
    'schedule_cancellations/c1',
    'settlement_memos/2026-12',
    'site_settings/student_tab',
    'site_settings/personal_categories',
    'weekly_locks/2026-12-14',
    'weekly_memos/2026-12-14',
    'consultations/c1',
    'consultations/c1/photos/p1',
    // 앱 안 백업
    'backups/b1',
    'backups/b1/chunks/0',
    // 보티즈 / 어카운트
    'acc_projects/p1',
    'acc_projects/p1/photos/ph1',
    'acc_transactions/t1',
    'acc_transactions/t1/photos/ph1',
    'youtubeChannels/default',
    // 매니지먼트
    'artists/a1',
    'artistPrivate/a1',
    'mgmtCategories/m1',
    'mgmtSettings/votiz_category_map',
    'artistLedger/l1',
    'artistLedger/l1/photos/ph1',
    'artistCases/k1',
    'artistSettlements/st1',
    // 혹시 모를 새 컬렉션(규칙에 이름이 안 적힌 것도 원장은 되어야 한다)
    'someFutureCollection/x1',
    'someFutureCollection/x1/sub/y1',
    // 에이전트 전용 — 원장이어도 클라이언트에서는 막혀야 한다
    'agentSecrets/kakao',
    'agentSecrets/kakao/sub/x',
    'agentLogs/2026-12-19',
    'agentLogs/2026-12-19/sub/x',
];

const METHODS = ['get', 'list', 'create', 'update', 'delete'];
const AGENT = (p) => p.startsWith('agentSecrets/') || p.startsWith('agentLogs/');

/** 모든 조합. 기대값은 '지금 규칙' 기준(agent 두 컬렉션만 전부 거부). */
const CASES = [];
for (const p of PATHS) {
    for (const [who, uid] of ACCOUNTS) {
        for (const method of METHODS) {
            const owner = uid === OWNER_PROD || uid === OWNER_DEV;
            CASES.push({ path: p, method, uid, who, expect: owner && !AGENT(p) ? 'ALLOW' : 'DENY' });
        }
    }
}

const auth = new GoogleAuth({ credentials: key, scopes: ['https://www.googleapis.com/auth/cloud-platform'] });
const client = await auth.getClient();

/**
 * 규칙 한 벌을 시뮬레이션한다.
 * 기대값을 전부 ALLOW 로 넣어 돌리면 state 가 **실제 동작**이 된다
 * (SUCCESS = 허용됨, FAILURE = 거부됨). 그래야 두 규칙을 그대로 비교할 수 있다.
 */
/**
 * 시뮬레이션 권한이 없을 때 — 적어도 **문법 검사**는 한다.
 * 룰셋을 만들어 보고(릴리스는 안 건드린다) 바로 지운다. 그래도 실패로 끝낸다:
 * '기존 규칙을 고친 것' 이라 문법만으로는 확인됐다고 할 수 없다.
 */
async function noPermission(source, label) {
    console.error('');
    console.error(`  이 서비스 계정(${key.client_email})에 firebaserules.rulesets.test 권한이 없습니다.`);
    console.error(`  프로젝트 ${key.project_id} 의 IAM 에서 이 계정에`);
    console.error('  "Firebase Rules 관리자"(roles/firebaserules.admin) 를 주면 바로 됩니다.');
    console.error('  (확인: cloudresourcemanager testIamPermissions 로 firebaserules.rulesets.test 가 보이면 된 것)');
    try {
        const made = await client.request({
            url: `https://firebaserules.googleapis.com/v1/projects/${key.project_id}/rulesets`,
            method: 'POST',
            data: { source: { files: [{ name: 'firestore.rules', content: source }] } },
        });
        await client.request({ url: `https://firebaserules.googleapis.com/v1/${made.data.name}`, method: 'DELETE' });
        console.error(`\n  문법 검사만: ${label} 규칙 문법 OK (임시 룰셋을 만들었다 지웠습니다 — 배포·릴리스는 안 건드림)`);
    } catch {
        console.error(`\n  문법 검사도 못 했습니다 (${label}).`);
    }
    console.error('  → 시뮬레이션을 못 했으므로 **확인되지 않음**으로 처리합니다.');
}

async function runSuite(source, label) {
    // Rules API 는 한 번에 보낼 수 있는 시험 개수에 상한이 있다
    // ("Request has too many test cases") → 100개씩 나눠 보내고 결과를 잇는다.
    const CHUNK = 100;
    const out = [];
    for (let start = 0; start < CASES.length; start += CHUNK) {
        const part = CASES.slice(start, start + CHUNK);
        let res;
        try {
            res = await client.request({
                url: `https://firebaserules.googleapis.com/v1/projects/${key.project_id}:test`,
                method: 'POST',
                data: {
                    source: { files: [{ name: 'firestore.rules', content: source }] },
                    testSuite: {
                        testCases: part.map((c) => ({
                            expectation: 'ALLOW',
                            request: {
                                auth: c.uid ? { uid: c.uid, token: { sub: c.uid } } : null,
                                method: c.method,
                                path: `/databases/(default)/documents/${c.path}`,
                            },
                        })),
                    },
                },
            });
        } catch (e) {
            const msg = e?.cause?.message || e?.message || String(e);
            console.error(`[실패] ${label} 규칙 시뮬레이션 요청 (${e?.status || '?'}): ${msg}`);
            if (e?.status === 403) await noPermission(source, label);
            process.exit(1);
        }
        const issues = (res.data.issues || []).filter((i) => i.severity === 'ERROR');
        if (issues.length) {
            for (const i of issues) console.log(`🛑 [${label}] ${i.description}`);
            throw new Error(`${label} 규칙에 문법 오류가 있습니다.`);
        }
        const results = res.data.testResults || [];
        if (results.length !== part.length) throw new Error(`[${label}] 결과 수가 안 맞습니다 (${results.length}/${part.length})`);
        for (const r of results) out.push(r.state === 'SUCCESS' ? 'ALLOW' : 'DENY');
    }
    return out;
}

const current = fs.readFileSync(path.join(ROOT, 'firestore.rules'), 'utf8');

if (onlyRules) {
    const only = await runSuite(fs.readFileSync(onlyRules, 'utf8'), onlyRules);
    const bad = CASES.filter((c, i) => only[i] !== c.expect);
    bad.forEach((c) => console.log(`❌ ${c.expect} 기대 → ${c.method} ${c.path} (${c.who})`));
    console.log(`\n${CASES.length - bad.length}/${CASES.length} 통과 — ${onlyRules} (배포 안 함, 읽기 0건)`);
    process.exit(bad.length ? 1 : 0);
}

let baseSource;
try {
    baseSource = execFileSync('git', ['show', `${baseRef}:firestore.rules`], { cwd: ROOT, encoding: 'utf8' });
} catch {
    console.error(`🛑 ${baseRef}:firestore.rules 를 못 읽었습니다.`);
    process.exit(1);
}

console.log(`경로 ${PATHS.length}개 × 계정 ${ACCOUNTS.length}종 × 동작 ${METHODS.length}가지 = ${CASES.length}가지\n`);

const before = await runSuite(baseSource, baseRef);
const after = await runSuite(current, '지금');

// ── ① 두 규칙의 결과 차이
const diffs = CASES.map((c, i) => ({ ...c, before: before[i], after: after[i] })).filter((c) => c.before !== c.after);
const expectedDiff = diffs.filter((c) => AGENT(c.path));
const unexpected = diffs.filter((c) => !AGENT(c.path));

console.log(`■ ${baseRef} 규칙 vs 지금 규칙`);
console.log(`  달라진 경우: ${diffs.length}가지 (agentSecrets·agentLogs ${expectedDiff.length} / 그 외 ${unexpected.length})`);
unexpected.forEach((c) => console.log(`  ❌ ${c.method} ${c.path} (${c.who}) : ${c.before} → ${c.after}`));

// ── ② 컬렉션별 요약 표
const colOf = (p) => p.split('/')[0];
const cols = [...new Set(PATHS.map(colOf))];
const sumOf = (vals, filter) => {
    const picked = CASES.map((c, i) => [c, vals[i]]).filter(([c]) => filter(c));
    const allow = picked.filter(([, v]) => v === 'ALLOW').length;
    return `${allow}/${picked.length}`;
};
console.log(`\n■ 컬렉션별 '허용된 동작 수' (원장 2계정 / 남·비로그인)`);
console.log(`${'컬렉션'.padEnd(26)} ${baseRef.padEnd(13)}  지금`);
for (const col of cols) {
    const isOwner = (c) => c.uid === OWNER_PROD || c.uid === OWNER_DEV;
    const b = `${sumOf(before, (c) => colOf(c.path) === col && isOwner(c))} / ${sumOf(before, (c) => colOf(c.path) === col && !isOwner(c))}`;
    const a = `${sumOf(after, (c) => colOf(c.path) === col && isOwner(c))} / ${sumOf(after, (c) => colOf(c.path) === col && !isOwner(c))}`;
    const mark = b === a ? '  ' : AGENT(`${col}/x`) ? '✅' : '❌';
    console.log(`${mark} ${col.padEnd(24)} ${b.padEnd(13)}  ${a}`);
}

// ── ③ 지금 규칙이 기대값과 맞는지
const bad = CASES.filter((c, i) => after[i] !== c.expect);
bad.forEach((c) => console.log(`❌ ${c.expect} 기대 → ${c.method} ${c.path} (${c.who})`));
console.log(`\n■ 지금 규칙 기대값 검사: ${CASES.length - bad.length}/${CASES.length} 통과`);

const hardFail = bad.length > 0 || unexpected.length > 0;
console.log(hardFail ? '\n🛑 차이가 있습니다.' : '\n✅ agentSecrets·agentLogs 외에는 결과가 완전히 같습니다 (배포 안 함, 읽기 0건)');
process.exit(hardFail ? 1 : 0);
