# CoC2 AI Dialogue Mod — 프로젝트 체크포인트 & 로드맵

최종 갱신: 2026-11-23  
기준 게임 버전: **Corruption of Champions II `0.9.16`** (버전 비의존 설계)

---

## ✅ Phase A — 핵심 독립 AI 대화 모드 (완료 · 실전 검증 · 백업 완료)

- [x] 독립형 패키지 구조 (`coc2-ai-mod/`) 및 버전 비의존 인스톨러 (`install.py`, `Install.cmd`, `Remove.cmd`)
- [x] Electron Main/Preload 브리지 + **GitHub Copilot OAuth Device Flow** + OpenAI 호환 + Gemini 네이티브 API + Windows DPAPI 토큰 암호화
- [x] **274개 조건부(`v1.1` Flag-Driven) 캐릭터 프로필** 자동 탑재 및 실시간 컴파일러 (스포일러 차단, 변신 오버라이드, 평균 ~887 토큰)
- [x] 5단계 화자 자동 감지 (`rightHeader` → `bust` 초상화 → 전투 후 적 스냅샷 → 버튼 콜백 → 동행 동료) + 수동 그룹 초대(`+ Invite NPC...`) + 재감지(`↻`)
- [x] **Dynamic Profile** (AI 대화 관계 최우선 계층) + **`knownBy` 스코프 메모리** (인물별 기억 격리)
- [x] **Zero-Contamination 사이드카 세이브 동기화** (`(savestamp, hash)` 지문 바인딩 + 1000ms 지연 체크포인트 `WeakMap` 레이스 방지)
- [x] 실전 인게임 QA 통과: 대화 / `Return` 원복 / `Finish` 요약 / 수동 초대 / 세이브 간 완전 격리 / 인물별 메모리 분리

---

## ✅ Phase B — Wayfort 지하 가상 서브맵(Underfort) & 영구 주민 레지스트리 (완료 · 실전 검증 완료)

### 핵심 안전 원칙
- **원작 `RoomManager.rooms`, `currentLocation`, `CHARS` 절대 무수정** (바닐라 세이브 0% 오염 유지).
- 원작 장소의 NPC 제거, 퀘스트 수정, 사망/재등장 분기 변조 금지 (단일 `charId` 공유로 기억·프로필 통합).
- 원작 전투 승리 콜백과 보상은 항상 정확히 1회만 실행.

### 완료된 항목
- [x] **B1**: 단일 `charId` 공유 영구 주민/포로 레지스트리 (`src/core/resident-store.js`) + `MemoryStore` v2 원자적 직렬화
- [x] **B2**: Wayfort 본성 17구역 가상 서브맵 (`underfort-map.js`, `underfort-adapter.js`) + 네이티브 WASD(6/12/11/10) + SVG 미니맵 + `showBust` 초상화 + `Relocate` / `Resident ↔ Captive` 전환 + 디버그 진입 토글
- [x] **B3**: `Finish` AI 정착/포획 복수 제안(`residencyProposals[]` — 페어/그룹 동시 영입 지원) → 사용자 승인 카드 + 세이브 간 완전 격리 실전 QA 통과

---

## ✅ Phase C — Strong Track A + B (특성/각인/선물/즉석 퀘스트/휘발성 스탯 버프/NPC 선제 대화)

- [x] **C1 (`WorldLedger`)**: 비공개 특성(`traits`), 조건부 가시 각인(`marks` — 전체/동료/종족/특정 인물 필터), 선물·아이템(`items`), 즉석 AI 퀘스트(`quests`), 모드 동행자(`followers`) + `MemoryStore` v3 원자적 직렬화
- [x] **C2 (`StatOverlayAdapter` — Strong Track B)**: 활성 특성·각인·장착 아이템의 스탯 델타를 런타임 `window.pc`에 실시간 반영하고, `SaveLoad` 저장/체크포인트 직전 자동 해제(`unapply`) → 직후 재적용(`reapply`)으로 바닐라 세이브 0% 오염 보장
- [x] **C3 (`💬 NPC First` 선제 대화 & 통합 `Finish` 승인)**: 원클릭으로 NPC가 각인/퀘스트/기억에 반응하며 먼저 말을 거는 Proactive Greeting + `Finish` 통합 승인 카드
- [x] **C4 (`F9 → Ledger & Marks` 탭)**: 실시간 스탯 오버레이 토글/현황 및 특성·각인·아이템·퀘스트 직접 관리 UI

---

## ✅ Phase C.5 & Phase D — 최종 완성 & UI/UX 폴리싱 (완료)

- [x] **3대 관계 지표 (`Impression`, `Credibility`, `Deference` `-100..+100`)**: `Dynamic Profile` 저장 + 프롬프트 태도 해석 라벨 주입 + `Finish` `metricDeltas` 자동 누적 + `F9` 슬라이더 편집
- [x] **자연스러운 제거/교체/완료 & 바닐라 인벤토리 연동**: `mark_remove`, `trait_remove`, `item_remove`, `quest_fail`, `vanilla_item_give`(승인 시 실제 `pc.inventory` 차감), 모드 아이템 `Use`(소비 시 시간제 Track B 버프 발동)
- [x] **시간 경과(`window.timestamp`) / 전투 종료 자동 만료 버프·디버프** + 스탯 효과 사전 요약 프롬프트 내장 (`document.hidden` 시 자동 대기)
- [x] **RisuAI 스타일 `F9` 좌측 사이드바 UI 개편**:
  - **🤖 Chat Bot & Params**: `Temperature`, `Top-P`, `Frequency Penalty`, `Presence Penalty`, `Max Output`, `Recent Turns` 슬라이더
  - **📝 Prompt Template**: `Main Prompt`, `Global Note`, `Author's Note` 편집 & 기본값 복원
  - **🎭 Persona Presets**: 멀티 챔피언 페르소나 생성·전환·편집·삭제
- [x] **Underfort 17구역 & 주민 Blurb 풍성화** + 주민 화면 3대 지표 표시 + 임시 `debugUnlockUnderfort` 토글 제거 완료

---

## ✅ Phase E — 자율 사회 시뮬레이션 · 2~3칸 공간 인지 · 악마 타락 음모 · 3인칭 회상 컷씬 (완료)

- [x] **E1 (전 지역 2~3칸 인지 & Wayfort 한정 자율 이동)**: `src/core/world-sim.js` + `src/adapter/world-sim-adapter.js` — `RoomManager.rooms` + `UnderfortMap` 통합 공간 그래프(`WAYFORT_R8 ↔ UF_R8` 계단 브리지), 전 지역 마을 2~3칸 반경 NPC 인지 및 자율 관계 변화, Wayfort(지상+Underfort) 한정 자유 주민 자율 이동 (비-Wayfort 마을 NPC 이동 금지)
- [x] **E2 (4단계 권한 티어 & 악마 전용 `corruptor` 태그)**: `ResidentStore` 4단계 권한(`strict_captive` / `lax_captive` / `free_resident` / `trusted_aide`, UI 및 AI `Finish` 승인 카드 연동) + 악마 종족 전용 `corruptor` 태그(2명 이상 + 자유도 + 시간 누적으로 음모 시동)
- [x] **E3 (5단계 체크포인트 타락 & 도미노 확산 & 거점 전복 대치)**: `0..100` 5단계(`Unblemished` → `Tempted` → `Compromised` → `Enthralled` → `Subjugated`), `25/50/75/100` 영구 체크포인트(정화 하한), 75+ 도미노 확산, **원래 종족 유지 불변식(악마화 금지)**, 임계치 도달 시 Wayfort/Underfort 진입 **'🩸 Wayfort Subversion' 대치 배너** + 합동 선제 대치 프롬프트
- [x] **E4 (3인칭 미목격 회상 컷씬 모달 & 몰입/GM 이중 UI)**: 플레이어 부재 중 벌어진 사건 시드(`unseenEvents`) 기반 **3인칭 Echo Vignette 모달** (`✨ Generate 3rd-Person Flashback` · `📌 Imprint to NPC Memory(knownBy)` · `💬 Continue in Present`), `F9 → 🌐 World Sim` 탭(몰입 기본 + `👁️ GM / Observer Mode` 토글), `MemoryStore` v4 원자적 사이드카 직렬화 + 즉석 AI 퀘스트 제안 감도 보강
