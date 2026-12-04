# microDuck 강좌 (studyMicroDuck)

<p align="center"><img src="src/site/img/microduck.png" alt="microDuck" width="180"><br><sub>시뮬레이터로 렌더링한 microDuck · 메시 CC BY-NC-SA 4.0 © Pollen Robotics</sub></p>

Pollen Robotics의 오픈소스 이족 로봇 **microDuck**을 브라우저 안의 MuJoCo 시뮬레이터로 배우는 **비공식** 인터랙티브 강좌입니다.

- **28개 레슨, 6부 구성**: 시작하기 → 시뮬레이터 메뉴 → 시뮬레이션 원리 → Python 프로그래밍 → 강화학습 → 실물 로봇 프로그래밍
- **레슨 내장 시뮬레이터**: 레슨 안의 `▶ 여기서 시뮬레이터 실행` 블록에서 실물과 같은 MJCF·정책·50 Hz robotd 제어 루프를 바로 실행합니다. 메뉴는 조작, 시나리오, 관절·기구학, 회로·버스, 텔레메트리, 스크립트, 강화학습, 기술 문서 8개입니다. 시뮬레이터는 별도 사이트를 불러오지 않고 이 저장소에 직접 내장되어 있습니다(`src/embed/ducksim.js`).
- **Python Playground**: Pyodide로 브라우저에서 Python을 실행하고, `microduck` 모듈(`robot`, `sim`, `md`)로 같은 페이지의 시뮬레이터를 프로그래밍합니다. 예제 35개(「5. 실물 연결」 예제 4개는 `microduck-real run`으로 실물에서도 그대로 실행).
- **실물 연결**: 실물 robotd에 JSON-RPC로 붙는 Python 클라이언트, SSH 터널, 데드맨, 안전 절차(l28). Playground와 같은 이름으로 실물을 다루는 비공식 패키지 **microduck-real**([python/](python/README.md), 가짜 robotd 포함):
  `pip install "git+https://github.com/samcho93/studyMicroDuck#subdirectory=python"`
- **강화학습**: 관측 61/행동 14, 보상 설계, PPO, Web Worker 안의 브라우저 PPO 학습, Python `md.Env`로 정책 탐색과 배포.

배포본: https://samcho93.github.io/studyMicroDuck/

## 실행

```powershell
npm install
npm run dev
```

http://localhost:5180 을 엽니다. `npm run build`는 `dist/`에 정적 사이트를 만듭니다(상대 경로이므로 아무 정적 호스트에서나 동작합니다). `main`에 push하면 `.github/workflows/pages.yml`이 GitHub Pages로 배포합니다.

## 구조

```
content/curriculum.json   레슨 목록·제목·요약 (단일 출처)
content/lessons/lNN.md    레슨 본문 (문법: docs/AUTHORING.md)
content/figures/*.svg     레슨 그림
tools/build-content.mjs   md → lessons/*.html + index.html 생성, --check 로 검사
src/site/                 강좌 사이트 CSS/JS, 빌드용 하이라이터
src/embed/ducksim.js      내장 시뮬레이터 컴포넌트 (페이지당 1개 인스턴스, 블록 사이 이동)
src/playground/           Playground (CodeMirror, Pyodide, bridge.js, microduck.py, 예제)
src/sim, control, rl, render, ui   시뮬레이터 본체 (MuJoCo WASM, BAM 서보, robotd, PPO, 패널)
docs/PYTHON_API.md        Playground Python API
docs/EXAMPLES.md          Playground 예제 목록
python/                   microduck-real: 실물 robotd 클라이언트 패키지 + 가짜 robotd + 테스트
public/                   MJCF, 메시(JSON), 정책 가중치(JSON), 감정 데이터
```

레슨 문법 검사: `npm run check`.

## 라이선스

코드와 레슨 본문은 Apache-2.0 ([LICENSE](LICENSE)). 포함된 microDuck 메시는 **CC BY-NC-SA 4.0 © Pollen Robotics**(비상업 전용)입니다. 그 외 자료는 [ATTRIBUTION.md](ATTRIBUTION.md)를 참고하세요.
이 강좌는 Pollen Robotics와 관련이 없는 비공식 학습 자료입니다.
