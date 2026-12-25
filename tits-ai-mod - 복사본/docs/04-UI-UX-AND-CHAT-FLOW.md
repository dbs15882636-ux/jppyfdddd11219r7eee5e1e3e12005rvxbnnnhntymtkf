# UI/UX 및 본문 통합 대화 플로우 설계

- **문서 버전**: `v1.1 (Track A Implemented)`
- **상위 문서**: [00-MASTER-PLAN.md](./00-MASTER-PLAN.md)

---

## 1. 전체 UI/UX 원칙 & 비주얼 테마

- **배치 방식 (방식 1)**: TiTS React DOM(`#app`)을 침범하지 않는 **상시 HUD 툴바 + 슬라이드 드로어 + 모달** 구조.
- **비주얼 톤**: TiTS 공식 팔레트(`#2C3649` / `#3D5174` / `#8D31B0`) 기반 다크 네이비 + 퍼플 포인트.
- **입력 완전 격리 (`data-tits-ai-mod="true"`)**: `HudToolbar.installKeyboardIsolation`이 모드 UI 내부 및 입력 요소(`INPUT`, `TEXTAREA`, `SELECT`, `contentEditable`)의 `keydown`/`keyup`/`keypress` 전파(`stopPropagation`)를 차단해 TiTS 단축키(`WASD`, `1–9` 버튼 등)가 오작동하지 않게 보호한다(모드 글로벌 단축키 `F8`, `F9`, `Escape`, `Alt+W`, `Alt+L`은 정상 동작).

---

## 2. 상시 HUD 툴바 & 단축키 맵 (`src/ui/hud-toolbar.js`, `src/adapter/bootstrap.js`)

화면 상단 우측에 드래그 이동 가능한(`⋮⋮` 핸들) 4개 버튼 바를 배치하며, 바로 아래 영역을 토스트 알림 스택으로 사용한다(기본 지속시간 `4000ms`, 클릭 시 관련 드로어/항목으로 이동).

```text
                                      [⋮⋮] [💬 Chat F8] [👗 Wardrobe] [🎒 Ledger] [⚙️ Studio F9]
                                           ┌─────────────────────────────────────────────────┐
                                           │ 🔒 Locked Equipment: Slave Uniform (cannot...) │
                                           └─────────────────────────────────────────────────┘
```

| 버튼 | 단축키 | 동작 |
|---|---|---|
| `💬 Chat` | `F8` | 옵션 B AI 대화 모드 진입 / 하단 대화 입력 바 토글 |
| `👗 Wardrobe` | `Alt+W` | PC / Crew 개별 옷장 & 잠금 해제 슬라이드 드로어 토글 |
| `🎒 Ledger` | `Alt+L` | AI 원장(아이템·트레잇·일시효과·퀘스트) 슬라이드 드로어 토글 |
| `⚙️ Studio` | `F9` | RisuAI 스타일 설정창(AI Studio) 모달 열기/닫기 |
| *(닫기)* | `Escape` | 열려 있는 최상단 모달/드로어 닫기 |

---

## 3. 옵션 B: TiTS 본문 통합 AI 대화 플로우 (`src/adapter/ui-adapter.js`, `src/ui/chat-bar.js`)

### 3.1 진입 가드, 출력 파이프라인 & 인라인 턴 컨트롤
- **화면 차단 검사 (`ui-adapter.isBlockingScreen`)**: `ui.isModalVisible()`, `ui.state.modalType !== 0`, `ui.state.mainElement` (`MAIN_TEXT`=`1`, `MASTURBATION`=`5`, `REST`=`6` 외 화면 차단), 바닐라 활성 입력창/`[role='dialog']` 여부를 검사해 안전한 상태에서만 대화에 진입한다.
- **대화 진입 (`enterDialogue`)**:
  - 진입 직전 `ui.state` 스냅샷(`preText`, `postText`, `previousText`, `buttons`, `busts`, `nameShown`, `author`, `mainElement`, `savedBlockSaving`, `gamestate.inSceneBlockSaving`)을 캡처한다.
  - **`window.clearMenu()`와 `window.clearOutput()`을 모두 호출**하여 바닐라 선택 버튼 및 `1–9` 단축키 발동을 원천 차단한다.
- **본문 렌더링 (`renderActiveDialogue`)**:
  - `TT.outputParsed` / `ui.debouncedRender` 호환을 위해 **raw `\r`·`\n`이 없는 단행(single-line) HTML**만 `window.output()`으로 전달하고 모든 `[` / `]`는 `&#91;` / `&#93;`로 이스케이프한다.
  - `window.showBust(bustId)` 및 `window.showName(speakerName)` 연동.
  - 각 턴 카드 우측 상단에 **`Edit` / `Regenerate` / `Delete`** 인라인 버튼(`data-tits-turn-action`, 문서 위임 리스너)을 제공하며, 편집 시 ChatBar 편집 모달, 리롤·삭제 시 `SessionController`의 `turnDeltaSnapshot` 롤백 및 그룹 전체 로그 동기화가 즉시 실행된다.

### 3.2 하단 대화 입력 바 (`src/ui/chat-bar.js`, `v1.1`)
- **상단 컨트롤**: `[화자 선택 ▾]` · **`[👥 Browse]`** · **`[Group +]`** · `[NPC First]` · `[🔍 Inspector]` · `[Return]` · `[Finish ⚠]`
- **`Location × Category` 대형 캐릭터 피커 모달 (`[data-tits-modal="character-picker"]`)**:
  - `[👥 Browse]`(주 화자 선택)와 `[Group +]`(동석자 초대) 모두 대형 피커 모달로 통합.
  - **1차 위치 탭** (개수 배지 포함): `All`, `Ship / Crew`, `Mhen'ga`, `Tavros Station`, `Tarkus`, `New Texas`, `Myrellion`, `Uveto`, `Zheng Shi`, `Dhaal`, `Phaedra`, `Vesperia`, `Gastigoth`, `Misc`.
  - **2차 역할 태그 필터/섹션 분리**: `Recruitable` → `Persistent NPC` → `Recurring Enemy` → `Boss` → `Generic Enemy` (섹션 내부 알파벳순 정렬 + 검색 필터 지원).
- **입력 & 전송**: 다중행 입력창(`Enter` 전송, `Shift+Enter` 줄바꿈), `[Send]` / 생성 중 `[Cancel]` 버튼(세대/취소 가드 연동), `[✕]` 닫기.

### 3.3 `Return` vs `Finish` 동작 및 안전 경고 모달

| 항목 | `Return` | `Finish` |
|---|---|---|
| **UI 복원** | 캡처한 `ui.state` 스냅샷 복원 + `ui.render()` | `window.processTime(minutes)` + `window.mainGameMenu()` |
| **시간 경과** | **0분 (미경과)** | **경과 (기본 제안 `30`분, 모달에서 수정 가능)** |
| **HypaV3 요약** | `autoSummarizeOnReturn === true`일 때만 실행 | **항상 자동 요약 실행** |
| **안전 경고** | 전투 직후/시나리오 이벤트 중 안전 복귀 | **전투 후/이벤트 중 사용 금지 경고 모달 필수 표시** |

- **`Finish` 확인 모달**: 전투 후 장면이나 시나리오 이벤트 진행 중 `Finish`를 사용하면 키 아이템·보상·플래그를 놓칠 수 있음을 경고하고, 경과 분 입력란(기본 `30`)과 `[Cancel]` / `[Confirm Finish]` 버튼을 제공한다.

### 3.4 화자 자동 감지 (`src/adapter/scene-detector.js`)
1. `ui.state.nameShown` ↔ 프로필/캐릭터 매칭
2. `ui.state.busts` (`_NUDE`/`_ALT` 등 접미사 정규화) ↔ 캐릭터 ID 매칭
3. 최근 출력 텍스트(`ui.state.preText` HTML 제거 후) 언급 캐릭터 분석
4. `currentLocation` (+ `ExtensionRegistry.getExtraLocations`) 기반 위치 힌트 후보 제안
5. 미확정 시 화자 선택 드롭다운으로 수동 선택

---

## 4. 구현된 대형 풀스크린 오버레이 & 모달 (`src/ui/*.js`, `v1.1`)

1. **MMORPG 풀스크린 10슬롯 Wardrobe (`src/ui/wardrobe-drawer.js`, `Alt+W`, `96vw × 92vh`)**:
   - 상단 헤더: `[PC]` / `[Crew: <charId> ▾]` 전환, `[Wardrobe Projection: ON/OFF]`, `[+ Add Custom Item]`, `[✕ Close]` (배경 클릭/`ESC` 닫기).
   - **3컬럼 페이퍼돌 레이아웃**: 좌 5칸(`armor`, `upperUndergarment`, `lowerUndergarment`, `accessory`, `shield`) / 중앙(캐릭터 요약, PC 코디 프리셋 또는 Crew 3지표 & `[Request Outfit Change]`) / 우 5칸(`meleeWeapon`, `rangedWeapon`, `combatImplant`, `utilityImplant`, `equippedPiercings`).
   - **일반 슬롯 클릭 → 그리드형 옷장 인벤토리 팝업 (`slot-inventory`)**: 검색, 전체 슬롯 보기 토글, 카드 그리드, 우측 상세 정보 패널(`[Equip]`/`[Unequip]`/`[Delete Item]`).
   - **🔒 잠긴 슬롯 클릭 → 전용 잠금 액션 팝업 (`unlock-attempt`, 인벤토리 그리드 미노출)**: 아이템 상세 보기 + `WardrobeStore.getAllowedUnlockMethods(lock)` 기반 필터링 버튼:
     - `electronic`/`biometric`: `💻 Hack (INT)` *(실패 시 경고 알림)* 표시, `Lockpick` 숨김
     - `mechanical`/`restraint`: `🗝 Lockpick (REF)` *(무알림 + 60분 쿨다운)* 표시, `Hack` 숨김
     - `hybrid`: 둘 다 표시
     - 공통: `💪 Force Open (PHY)` *(실패 시 경고 알림)* · `🙏 Beg/Negotiate` *(AI 대화 연결)* · `🔑 Use Key` · `GM Force Unlock`
2. **MMORPG 풀스크린 World Ledger (`src/ui/ledger-drawer.js`, `Alt+L`, `96vw × 92vh`)**:
   - 상단 탭(건수 배지 포함) + `[+ Add]`, 배경 클릭/`ESC` 닫기:
     - **`Items`**: 카테고리 필터(`ALL`/`EQUIPMENT`/`CONSUMABLE`/`KEY`/`MISC`) + 검색 + 2패널 아이템 카드 그리드 & 우측 상세 인스펙터
     - **`Traits & Marks`**: 좌 `🔒 Private Traits` / 우 `✨ Visible Marks` (`visibleTo` 배지) 2단 분리 보드
     - **`Temp Effects`**: 잔여 시간 배지 & 진행 바가 달린 대형 버프/디버프 카드 보드
     - **`Quests`**: 상태 필터(`ALL`/`ACTIVE`/`COMPLETED`/`FAILED`) + 좌측 목록 / 우측 상세 브리핑 2패널 퀘스트 저널
   - 모든 섹션에서 GM `[+ Add]` / `[Edit]` / `[Delete]` 지원.
3. **Request Inspector 모달 (`src/ui/inspector-modal.js`)**:
   - 역할별 컬러 카드, 출처 배지, 토큰 수, `⚠ System Order Warning` 배지, 메시지별 인라인 수정 + `[Send Modified (One-Shot)]`, `[View Raw JSON]` / `[Copy JSON]`
   - `bootstrap.js`는 `lastInspectorPayload`를 `aux`/HypaV3 백그라운드 호출로부터 격리(`role === 'main'` 요청만 반영)하고, `Send`뿐 아니라 **`NPC First` 호출 시에도** 최신 프롬프트와 추적 정보를 갱신한다.
4. **TiTS AI Studio 모달 (`src/ui/studio-modal.js`, `F9`)**:
   - 좌측 사이드바 6개 탭:
     - `채팅 봇`: `main`/`aux` 공급자 전환, Copilot OAuth Device Flow 로그인, OpenAI/Gemini 설정, `sendSamplingParams` 토글, `stateExtractionMode` (`inline`/`aux`/`off`) & `auxExtractionPrompt` 편집, `.risup`/`.risupreset` Import/Export, `PromptItem[]` 6종 블록 드래그&드롭/토글/추가/삭제/토큰 추정
     - `페르소나`: 멀티 페르소나 CRUD (`username`, `userNote`, `personaPrompt`, `userIcon`)
     - `기타 봇 (HypaV3)`: `.json` 프리셋 Import/Export, 요약/재요약 프롬프트·비율·플래그 편집, **`🧠 Open HypaMemory Manager` 모달**(요약 청크 조회/편집/삭제, `★ Pinned`, 카테고리, `metrics` 배지, `[Summarize Now]`, `[Re-summarize Selected]`, `[Rebuild Local Index]`)
     - `Inspector`: 실시간 프롬프트 검사기 임베드
     - `프로필/관계`: 204개 캐릭터 검색, 조건부 컴파일 결과 미리보기, `Dynamic Profile` 3지표/`alertQueue` 편집·초기화, 유저 오버라이드 저장
     - `진단/세이브`: TiTS 버전, 현재 세이브 지문, 스냅샷 목록/Export/Import, 데이터 폴더 열기, 활성 `ExtensionRegistry` 프로바이더 목록

---

## 5. Phase 2 (정착지 모드) UI 확장 예약 지점

- HUD 툴바: `ExtensionRegistry` 기반 `[🏠 Station]` 등 추가 버튼 슬롯 확장 가능
- Wardrobe 드로어: 정착지 거주/감금 NPC까지 `Crew` 드롭다운으로 합류 가능 (`getCharacterMetadata` / `canChangeCrewOutfit`)
- AI Studio `프로필/관계` 및 `진단/세이브`: 등록된 `ExtensionProvider` 목록 및 확장 메타데이터 표시 구현 완료
