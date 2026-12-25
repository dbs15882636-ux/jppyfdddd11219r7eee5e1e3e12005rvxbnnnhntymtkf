# CoC2 AI Dialogue Mod — v1.0 공식 체크포인트 & 개발자 인수인계 기준서

- **작성일**: 2026-11-25
- **상태**: **Phase A · B · C · C.5 · D 전 단계 완료 및 신버전 CoC2 실전 플레이테스트 통과 (에러 0건)**
- **자동화 테스트**: `22 / 22 PASS` (`npm test` / `node --test tests/*.test.cjs`), 21개 소스 모듈 `node --check` 통과, 274개 캐릭터 프로필 전수 컴파일 0오류 (평균 ~887 토큰 / 최대 ~1,239 토큰)

---

## 1. 완료된 기능 진척도 요약

| Phase | 구현 내용 | 검증 상태 |
|---|---|---|
| **사전 분석 & 프로필** | CoC2 `0.9.16` 38개 JS(97.66MB) 완전 분석 문서 6편(`분석 문서/`) + 버전 비의존 추출기(`도구/extract-character-data.cjs`) + **274개 `v1.1` 조건부 캐릭터 프로필**(`캐릭터 프로필/*.profile.json`) | ✅ 완료 · 0오류 |
| **Phase A** | 독립형 인스톨러(`install.py`, `Install.cmd`, `Remove.cmd`), Electron Main/Preload 브리지, **GitHub Copilot OAuth Device Flow** + OpenAI 호환 + Gemini API, DPAPI 토큰 암호화, `v1.1` 프로필 컴파일러, 5단계 화자 자동 감지, `Dynamic Profile` 최우선 계층, `knownBy` 스코프 메모리, `(savestamp, hash)` 바닐라 무오염 사이드카 + `WeakMap` 1000ms 지연 체크포인트 동기화 | ✅ 완료 · 실전 QA 통과 |
| **Phase B** | **Wayfort 지하 가상 서브맵(Underfort 17구역)**, 네이티브 WASD 슬롯(`6/12/11/10`), SVG 미니맵, 원작 `showBust` 초상화, **단일 `charId` 공유 영구 주민/포로 레지스트리**(원래 마을 ↔ 지하 거점 기억·프로필 100% 통합), `Finish` 복수 페어/그룹 동시 영입 제안(`residencyProposals[]`) → 사용자 승인 카드 | ✅ 완료 · 실전 QA 통과 |
| **Phase C** | **Strong Track A + B (`WorldLedger`)**: 비공개 특성(`traits`), 조건부 가시 각인(`marks` — `all`/`party`/`races`/`chars`), 선물/아이템(`items`), 즉석 AI 퀘스트(`quests`), 모드 동행자(`followers`), **Track B 휘발성 런타임 스탯 오버레이(`StatOverlayAdapter`)** + 세이브 직전 자동 해제/직후 재적용(0% 오염), **`💬 NPC First` 선제 대화** | ✅ 완료 · 실전 QA 통과 |
| **Phase C.5 & D** | **3대 관계 지표(`Impression`, `Credibility`, `Deference`, `-100..+100`)**, 활성 원장 전달을 통한 `mark_remove`/`trait_remove`/`item_remove`/`quest_fail` 제거·교체, 바닐라 인벤토리 읽기 및 선물 시 실제 `pc.inventory` 차감(`vanilla_item_give`), 모드 아이템 `Use`(시간제 버프 발동), 시간 경과(`window.timestamp`)/전투 종료 자동 만료 버프, **RisuAI 스타일 `F9` 좌측 사이드바 UI**(파라미터 슬라이더 · 프롬프트 템플릿 · 멀티 페르소나), Underfort 17구역/주민 Blurb 풍성화, 임시 디버그 토글 제거 | ✅ 완료 · **신버전 CoC2 실전 통과** |

---

## 2. 디렉토리 및 4계층 파일 구조

```text
f:\내 드라이브\작업 폴더\
├── 원본 CoC\                  # 실전 설치 테스트 대상 (바닐라 번들 무수정)
├── 복사본 CoC\                # ⚠️ 절대 수정 금지 (사용자 순정 백업)
├── 분석 문서\                 # CoC2 엔진 6파트 분석 기준서
├── 도구\                      # extract-character-data.cjs (신버전 캐릭터/플래그 추출기)
├── 캐릭터 프로필\             # 274개 *.profile.json + _SCHEMA.md (v1.1)
└── coc2-ai-mod\               # 독립 모드 패키지 (외부 npm 의존성 0개)
    ├── package.json           # npm test -> node --test tests/*.test.cjs
    ├── install.py             # main.js / preload.js / index.html 3개만 얇게 패치 & 바이트 단위 백업/복원
    ├── Install.cmd / Remove.cmd # 순수 ASCII 래퍼 (한글 프롬프트는 install.py가 UTF-8로 처리)
    ├── docs/
    │   ├── ROADMAP.md
    │   └── CHECKPOINT-v1.0.md # 본 문서
    ├── src/
    │   ├── main/              # [계층 1] Electron Main 프로세스 (.cjs, Node 12/14 호환!)
    │   │   ├── index.cjs          # IPC 핸들러, 설정/토큰, 프로필 로더, createCancelToken()
    │   │   ├── credentials.cjs    # Windows DPAPI (CurrentUser) 암호화
    │   │   ├── llm-client.cjs     # Copilot OAuth Device Flow + 세션 토큰 자동 갱신, OpenAI 호환, Gemini
    │   │   └── snapshot-store.cjs # (savestamp, hash) 불변 사이드카 스냅샷 저장/내보내기/가져오기
    │   ├── preload/
    │   │   └── bridge.cjs         # contextBridge -> window.coc2AI
    │   ├── core/              # [계층 2] 100% 게임 독립 순수 로직 (UMD: 브라우저 + Node 테스트 겸용)
    │   │   ├── condition-eval.js      # 선언형 when 조건식 평가기 (eval 금지)
    │   │   ├── profile-compiler.js    # v1.1 프로필 -> 구분 블록 텍스트 컴파일러
    │   │   ├── underfort-map.js       # Wayfort 본성 17구역 가상맵 + SVG 미니맵
    │   │   ├── resident-store.js      # 단일 charId 공유 영구 주민/포로 저장소
    │   │   ├── world-ledger.js        # Traits(비공개), Marks(조건부 가시), Items(Equip/Use), Quests, Followers, 자동 만료
    │   │   ├── memory-store.js        # Dynamic Profile(3지표), knownBy 스코프 메모리, v3 원자적 직렬화
    │   │   ├── prompt-builder.js      # 블록 헤더 프롬프트 조립(RisuAI 템플릿/페르소나/3지표/각인/인벤토리) + 아키비스트 요약
    │   │   └── session-controller.js  # 세대/취소 가드 세션 머신 + NPC First + Finish 통합 제안 파싱
    │   ├── adapter/           # [계층 3] CoC2 본편 전역과 접촉하는 유일한 계층
    │   │   ├── state-reader.js        # 읽기 전용 라이브 스냅샷 + 바닐라 인벤토리 읽기/합법 차감
    │   │   ├── ui-adapter.js          # ui.state 스냅샷 복원(Return), &#91;/&#93; 이스케이프, DOM 모달 감지
    │   │   ├── scene-detector.js      # 5단계 화자 자동 감지 + handleFightFinished 전투 후 상태 유지
    │   │   ├── underfort-adapter.js   # 가상 서브맵 UI, WASD 슬롯(6/12/11/10), Blurb, showBust, WAYFORT_R8 진입
    │   │   ├── stat-overlay.js        # Track B 휘발성 스탯 오버레이 + document.hidden 안전 만료 워처
    │   │   ├── save-hook.js           # SaveLoad 훅 + 1000ms 지연 체크포인트 WeakMap + withUnapplied() 가드
    │   │   └── bootstrap.js           # 단일 결정적 부팅 진입점 + F8/F9 단축키
    │   └── ui/                # [계층 4] 모드 자체 오버레이 UI (data-coc2-ai-mod="true", CoC2 단축키 차단)
    │       ├── chat-overlay.js        # F8 대화 바, 💬 NPC First, 그룹 초대, 통합 승인 카드
    │       └── settings-modal.js      # F9 RisuAI 스타일 좌측 사이드바 7탭 관리창
    └── tests/                 # 7개 테스트 파일, 총 22개 자동화 테스트
```

---

## 3. 추가 모딩 시 반드시 상기해야 할 설계 의도 & 기술 제약 (함정 방지)

### A. 런타임 / 문법 규칙
1. **구버전 Electron Main Node.js 호환 (`src/main/*.cjs`)**:
   - CoC2 내장 Electron의 Main 프로세스는 Node 14 이하 런타임입니다.
   - **`AbortController`, `AbortSignal`, `fetch`, `structuredClone`, `Object.hasOwn`, `String.prototype.replaceAll` 사용 금지!** (취소 토큰은 `index.cjs`의 `createCancelToken()` 사용, HTTP는 내장 `https`/`http` 사용)
2. **UMD 이중 모듈 패턴 (`src/core/*.js`, `src/adapter/*.js`, `src/ui/*.js`)**:
   - 모든 렌더러 모듈은 Node(`module.exports`)와 브라우저(`globalThis.Coc2AI.<Module>`) 모두에서 동일하게 로드됩니다.
   - `install.py`의 `RENDERER_SCRIPTS` 배열 순서가 곧 `<script defer>` 의존성 로드 순서입니다. 새 파일 추가 시 반드시 의존성 순서대로 `RENDERER_SCRIPTS`에 등록하고, `bootstrap.js`에서 네임스페이스 객체 vs 클래스 구조분해를 정확히 맞출 것 (예: `const StateReader = NS.StateReader;` vs `const { MemoryStore } = NS.MemoryStore;`).
3. **Windows 배치 파일 규칙 (`Install.cmd`, `Remove.cmd`)**:
   - `.cmd` 파일은 반드시 **순수 ASCII**로 유지하고, 한글 프롬프트나 드래그&드롭 따옴표 정리는 Python(`install.py`)이 `PYTHONUTF8=1`로 처리합니다. (`cmd.exe`의 `if (...)` 안에 한글이나 닫는 괄호 `)`가 들어가면 파싱이 깨짐)

### B. CoC2 엔진 안전 경계 (절대 깨지 말 것)
1. **원작 세이브 0% 무오염 (Zero-Contamination)**:
   - 원작 `SaveLoad.getSaveObject()` 결과 JSON을 절대 수정하거나 MD5를 재계산하지 않습니다 (`validateAndParseSave`의 `<`/`>` XSS 필터 및 `taintedSave` 방지).
   - 커스텀 Perk/Power/Item 클래스를 `CHARS`/`pc`에 절대 주입하지 않습니다.
   - 실제 스탯 버프/디버프(Track B)는 반드시 `StatOverlayAdapter.withUnapplied()`로 저장 직전 해제 → `finally`에서 재적용합니다.
   - 바닐라 인벤토리에서 **기존 바닐라 아이템을 제거(`removeVanillaItem`)**하는 것만 허용됩니다.
2. **UI 렌더링 & 파서 안전**:
   - CoC2 `debouncedRender`는 매 렌더마다 `ui.state.preText`에 `Parser.parse()`를 재실행합니다 → AI 텍스트의 `[` `]`는 반드시 `&#91;` `&#93;`로 이스케이프.
   - AI 대화 `Return` 및 Underfort `Ascend`는 절대로 `mainGameMenu()`를 재호출하지 않고, 진입 직전 캡처한 `ui.state` 스냅샷을 복원한 뒤 `ui.render()`만 호출합니다 (중복 `processTime`/이벤트/보상 방지).
   - `ui.state.textInputDefault`의 기본값은 `""`이므로 입력창 감지는 `#root` 내부의 실제 표시 중인 DOM `<input>`/`<textarea>`로만 판정합니다. React 16 비공개 fiber(`_reactRootContainer`) 접근 금지.
3. **전투 & 화자 감지**:
   - `CombatManager.handleFightFinished` 직후에는 `inCombat`이 아직 `true`이며, Victory 클릭 시 `cleanupCombat()`이 먼저 실행된 뒤 승리 후 선택 화면이 뜹니다. `postCombatInfo`는 `cleanupCombat()`에서 지우지 말고 `canOptions === true`(방 탐색 복귀) 또는 위치 변경 시에만 해제합니다.
4. **기억 & 정체성 격리**:
   - Underfort 주민은 원작 NPC/네임드 보스의 경우 **동일한 `charId`를 공유**(복제 ID 금지)해 프로필·Dynamic Profile·`knownBy` 메모리가 100% 통합되도록 유지합니다.
   - 모든 대화 요약은 `knownBy` 배열에 포함된 참여자에게만 노출합니다.
   - 비공개 `Traits`는 절대 NPC 프롬프트에 주입하지 않으며, `Marks`만 `visibility` 조건 검사 통과 시 주입합니다.
5. **기타 작업 수칙**:
   - `복사본 CoC` 폴더는 절대 건드리지 않습니다.
   - 게임 폴더 내 이미지 파일(`.png`, `.svg` 등)은 절대 열지 않습니다.
   - 백그라운드 타이머(`StatOverlayAdapter` 등)는 `document.hidden === true`일 때 동작을 건너뛰어 장시간 최소화 시 부하를 0으로 유지합니다.

---

## 4. 추후 추가 개선 메모 (v1.1+ 백로그)

1. **즉석 AI 퀘스트 제안 감도 튜닝 (신버전 실전 테스트 관찰)**:
   - 현재 `prompt-builder.js`의 `buildSummaryMessages`가 *"concrete lasting world changes... Quest/commission accepted"*로 보수적으로 적혀 있어, NPC가 대화 중에 *"다음에는 ~를 가져와 달라 / ~를 해 달라"*처럼 자연스럽게 부탁했을 때 `quest` 제안으로 바로 잡히지 않는 경우가 있음.
   - 추후 원할 때 `buildSummaryMessages`에 **"NPC가 플레이어에게 물건 조달·방문·전달·조사 같은 구체적 부탁/약속을 했고 플레이어가 수락하거나 긍정적으로 반응한 경우도 `quest`로 제안하라"**는 지침을 보강하면 자연스러운 즉석 퀘스트 생성률이 크게 올라감.
2. **CoC2 신버전 캐릭터 확장분 프로필 업데이트**:
   - 신버전에서 기존 캐릭터가 확장되거나 신규 NPC가 추가되면 `node 도구/extract-character-data.cjs --game "<신버전 경로>" --char <id>`로 변경분만 추출해 해당 `캐릭터 프로필/<id>.profile.json`을 업데이트하고 `Install.cmd`로 재설치.
