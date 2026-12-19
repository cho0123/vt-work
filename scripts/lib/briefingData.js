/**
 * 브리핑 확인에 쓸 학원 데이터를 **백업 JSON 파일에서** 읽는다 (Firestore 읽기 0건).
 *
 * 왜 파일인가: 브리핑 한 번 확인에 약 4,500건을 읽는다(재등록·회차가 전체 이력을
 * 요구하는 설계라 범위를 좁힐 수 없다 — CLAUDE.md '알려진 설계 이슈'). 미리보기를
 * 몇 번 돌리면 개발DB 하루 읽기 한도가 그대로 날아간다. 실제로 한 번 날려 봤다.
 *
 * 받는 파일: `{ docs: [{ path, data }] }` 모양이면 다 된다.
 *   · `npm run backup` 이 만드는 `backup/prod-*.json`
 *   · 앱 '입금확인 처리' 가 내려받는 `vt-backup-*.json`
 *   · `npm run briefing-preview -- --db --save=<파일>` 로 떠 둔 개발DB 사본
 *
 * 돌려주는 모양은 readAcademy(서버가 Firestore 에서 읽는 것)와 **같다** —
 * 그래야 같은 buildBriefing 에 그대로 넣을 수 있다.
 */
import fs from 'fs';
import path from 'path';
import { BACKUP_DIR } from './common.js';

/** backup/ 에서 가장 최신 운영 백업 파일 경로. 없으면 null. */
export function newestBackupFile() {
    if (!fs.existsSync(BACKUP_DIR)) return null;
    const files = fs
        .readdirSync(BACKUP_DIR)
        .filter((f) => /\.json$/.test(f) && /^(prod-|vt-backup-)/.test(f))
        .sort();
    return files.length ? path.join(BACKUP_DIR, files[files.length - 1]) : null;
}

/**
 * 백업 파일 → 브리핑 입력.
 * 백업에 없는 컬렉션은 빈 배열이 된다(예: 사진은 애초에 백업에 안 담긴다).
 */
export function loadAcademyFile(file) {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(raw.docs)) {
        throw new Error(`${file} 은 백업 파일 모양이 아닙니다 ({ docs: [{ path, data }] } 가 필요합니다).`);
    }
    const pick = (re, idx) =>
        raw.docs.filter((d) => re.test(d.path)).map((d) => ({ id: d.path.split('/')[idx], ...d.data }));

    const students = pick(/^students\/[^/]+$/, 1);
    const schedules = pick(/^schedules\/[^/]+$/, 1);
    const cancellations = pick(/^schedule_cancellations\/[^/]+$/, 1);
    const consultations = pick(/^consultations\/[^/]+$/, 1);
    const payments = raw.docs
        .filter((d) => /^students\/[^/]+\/payments\/[^/]+$/.test(d.path))
        .map((d) => ({ id: d.path.split('/')[3], studentId: d.path.split('/')[1], ...d.data }));

    return {
        students,
        schedules,
        payments,
        cancellations,
        consultations,
        reads: 0,
        source: `${path.basename(file)} (${raw.projectId || '프로젝트 미상'} · ${raw.exportedAt || '시각 미상'})`,
    };
}

/**
 * --file=<경로> 가 있으면 그 파일, 없으면 backup/ 의 최신 백업.
 * 쓸 파일이 없으면 무엇을 하라고 알려주고 멈춘다.
 */
export function resolveAcademyFile(fileArg) {
    const file = fileArg || newestBackupFile();
    if (!file) {
        console.error('🛑 쓸 백업 파일이 없습니다.');
        console.error('   운영 백업: npm run backup  (회사 PC, 운영 키 필요)');
        console.error('   개발DB 사본: npm run briefing-preview -- --db --save=backup/dev-dump.json');
        console.error('   또는 --file=<백업 json 경로> 로 직접 지정하세요.');
        process.exit(1);
    }
    if (!fs.existsSync(file)) {
        console.error(`🛑 파일이 없습니다: ${file}`);
        process.exit(1);
    }
    return file;
}
