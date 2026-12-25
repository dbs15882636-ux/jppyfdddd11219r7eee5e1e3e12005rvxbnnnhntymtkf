# CoC2 AI Dialogue Mod (`v1.0.0`)

Corruption of Champions II용 **독립형 · 업데이트 내성 · 바닐라 무오염(Zero-Contamination)** AI 대화 모드 패키지입니다.

## 핵심 특징
1. **원작 세이브 100% 무오염 (Zero-Contamination)**
   - CoC2 세이브 JSON이나 MD5 해시를 절대 수정하지 않습니다.
   - 각 세이브/오토세이브/체크포인트/던전 백업의 `(savestamp, hash)` 지문에 외부 사이드카 스냅샷(`userData/coc2-ai-mod/snapshots/`)을 1:1 바인딩합니다.
   - 모드를 제거하거나 CoC2가 새 버전으로 업데이트되어도 바닐라 세이브가 손상되지 않습니다.
2. **업데이트 내성 (Update-Resilient)**
   - Electron 진입 파일 3개(`main.js`, `preload.js`, `index.html`)만 얇게 패치하며, 설치 전 바이트 단위 원본 백업을 자동 생성합니다.
   - CoC2 Webpack 번들 해시나 특정 게임 버전에 묶이지 않습니다.
3. **274개 조건부(Flag-Driven `v1.1`) 캐릭터 프로필 기본 탑재**
   - 현재 세이브의 플래그, 퀘스트 진행도, 변신 상태(`Brint ↔ Brienne`, `Berwyn ↔ Wynne` 등)를 실시간 평가해 스포일러 없이 활성화된 블록만 깔끔한 텍스트 헤더 포맷으로 컴파일합니다.
4. **Dynamic Profile (최우선 AI 관계 원장) & `knownBy` 스코프 메모리**
   - AI 대화로 쌓아 올린 관계 변화는 `Dynamic Profile`에 기록되어 기본 프로필보다 최우선으로 적용되며, `F9` 관리창에서 직접 편집할 수 있습니다.
   - 대화 요약은 동석했던 인물(`knownBy`)에게만 공유되어 타 NPC의 전지적 시점을 차단합니다.
5. **GitHub Copilot 기본 지원 + OpenAI 호환 + Gemini API**
   - `F9` 설정창에서 **GitHub Copilot 원클릭 로그인(Device Flow)** + 자동 세션 토큰 갱신을 지원합니다.
   - API 키/토큰은 Windows DPAPI(`CurrentUser`)로 암호화되어 저장됩니다.

## 설치 및 제거
- **설치**: `Install.cmd` 실행 후 CoC2 게임 폴더 경로 입력 (또는 `python install.py install "<CoC2 폴더>"`)
- **제거**: `Remove.cmd` 실행 (원본 `main.js`, `preload.js`, `index.html` 바이트 단위 복원)

## 인게임 단축키
- **`F8`**: AI 대화 입력 바 열기 / 닫기 (그룹 초대, Send, Cancel, Finish & Summarize, Return)
- **`F9`**: 설정 / GitHub Copilot 로그인 / Dynamic Profile 편집 / Scoped Memory / 진단창 열기
