# 레슨 작성 가이드 (`tools/build-content.mjs` 문법)

- 파일: `content/lessons/lNN.md` (예: `l07.md`). 제목·요약·시간·난이도는 `content/curriculum.json`이 단일 출처 → **md 파일에 front matter와 `# 제목`을 쓰지 않습니다.** 본문은 `##`부터.
- 빌드: `npm run content` → `lessons/lNN.html` 생성. `npm run check` 는 필수 섹션과 문법 오류를 검사합니다.

## 필수 섹션 (이 순서, 정확히 이 제목)

```
## 학습 목표
## 이론
## 실습
## 자주 나는 오류와 해결
## 과제 / 미션
## 참고자료
```

`## 이론`, `## 실습` 아래에는 `###` 소제목을 자유롭게 둡니다. 필요하면 `## 실습` 다음에 `## 더 알아보기` 같은 섹션을 추가해도 됩니다(필수 6개는 반드시 존재).

## 지원 문법

| 문법 | 결과 |
|---|---|
| `## 제목`, `### 소제목` | 헤딩 + 우측 목차 |
| `:::tip 제목` … `:::` | 콜아웃. 종류: `tip` `info` `warning` `danger` `check` `task` `mission`. 제목 생략 가능. 안에 마크다운 사용 가능 |
| `@sim[panels=control,joints tab=joints scenario=flat variant=groundcontact height=520]` | **내장 시뮬레이터 블록**(한 줄 단독). 클릭하면 로딩. 모든 옵션 생략 가능(기본: 모든 패널, 현재 장면). `panels=none` 이면 오른쪽 패널 없이 3D만. 한 레슨에 여러 개 둘 수 있으며 같은 로봇이 마지막에 연 블록으로 옮겨 갑니다 |
| ` ```python run ` | Python 코드 + **Playground에서 열기** 버튼 (Playground에서 그대로 실행되어야 함, `docs/PYTHON_API.md` 의 API만 사용) |
| ` ```js sim ` | 시뮬레이터 **스크립트 탭**(JavaScript)에 붙여 넣어 실행하는 코드라는 배지 |
| ` ```python `, ` ```json `, ` ```text ` 등 | 일반 코드 블록 + 복사 버튼 |
| `@btn[~/playground.html?ex=sensors-plot] 예제 열기` | 강조 버튼 (`~/`는 사이트 루트). Playground 예제는 `?ex=예제id` |
| `[텍스트](~/lessons/l05.html)` | 사이트 내부 링크 |
| `@fig[name] 캡션` | `content/figures/name.svg` 인라인 삽입(SVG는 `currentColor`, `var(--accent)` 등 CSS 변수 사용 권장, viewBox 필수, 폭 720 이하) |
| `- [ ] 항목` | 체크리스트 |
| 표, 인용(`>`), 목록, `**굵게**`, `` `코드` `` | 일반 마크다운 |
| `$...$` | 쓰지 않습니다(LaTeX 렌더 없음). 수식은 유니코드로: `θ`, `ω`, `x²`, `Σ`, `·`, `‖v‖`, `→` |

## 문체와 내용 규칙

- 한국어 존댓말 서술체("~합니다"). 대상: Python 기초를 아는 대학·직업훈련 학생.
- 사실 근거: `src/docs/content.js`(기술 문서 10장)와 실제 소스(`src/**`). 소스에 없는 수치·기능을 지어내지 않습니다. 실물 로봇에 대한 불확실한 내용은 "(확인 필요)"를 붙입니다.
- 메뉴 설명은 **실제 UI 문구 그대로**(버튼·슬라이더 라벨) 인용하고, "무엇인가 → 왜 필요한가 → 어떻게 쓰는가 → 무엇을 관찰할까" 순서로 씁니다. UI 문구는 `src/ui/panel*.js`, `src/embed/ducksim.js`에서 확인합니다.
- 실습마다 `@sim[...]` 블록 또는 ` ```python run ` 코드 중 하나 이상을 넣습니다. 실습 단계는 번호 목록으로.
- "자주 나는 오류와 해결"은 **증상 → 원인 → 해결** 형식의 소제목(`###`) 또는 표로 3개 이상.
- "과제 / 미션"에는 `:::task` 1개 이상, 파트의 마지막 레슨에는 `:::mission` 1개.
- "참고자료"는 링크 목록: 관련 레슨(`~/lessons/..`), 기술 문서 장 이름, 공식 저장소(https://github.com/pollen-robotics, https://github.com/apirrone, https://mujoco.readthedocs.io, https://github.com/Rhoban/bam 등 실제 존재하는 것만).
- 분량: 레슨당 대략 250–450줄 마크다운. 표와 콜아웃을 적극 사용합니다.
- 비공식 강좌입니다. Pollen Robotics의 공식 자료처럼 쓰지 않습니다.
