# microduck-real

<p align="center"><img src="../src/site/img/microduck.png" alt="microDuck" width="180"><br><sub>시뮬레이터로 렌더링한 microDuck · 메시 CC BY-NC-SA 4.0 © Pollen Robotics</sub></p>

실물 microDuck의 **robotd**(JSON-RPC 2.0, `/run/robotd.sock`)에 연결하는 비공식 Python 패키지입니다. 강좌 Playground와 **같은 이름**(`robot`, `sim`, `md.rpc`, `md.record` …)을 써서, Playground에서 연습한 코드를 거의 그대로 실물에 옮길 수 있게 합니다.

> Pollen Robotics와 관련 없는 비공식 학습 도구입니다. 가짜 robotd(mock)로 테스트했고, **실물 로봇에서는 아직 검증하지 않았습니다.** 처음 실행할 때는 강좌 [28강](https://samcho93.github.io/studyMicroDuck/lessons/l28.html)의 안전 절차를 따르세요.

## 설치

Python 3.10 이상, 외부 의존성 없음(그래프를 그리려면 matplotlib).

```powershell
pip install "git+https://github.com/samcho93/studyMicroDuck#subdirectory=python"
```

```powershell
pip install "microduck-real[plot] @ git+https://github.com/samcho93/studyMicroDuck#subdirectory=python"
```

## 빠른 시작

```python
import microduck_real as md
from microduck_real import robot, sim

md.connect(ssh="microduck@192.168.1.42")  # SSH 터널을 직접 엽니다 (Windows 포함)

robot.start()              # robot.enable {"on": true} → 2초 램프 → 정책
robot.move(0.3)            # 0.1초마다 자동 재전송 (500 ms 데드맨 대비)
sim.wait(2)                # 실물에서는 실제 시간
robot.move(0.15, 0, 0.8)   # 걸으면서 회전
sim.wait(2)
robot.stop()
robot.head(head_yaw=0.4)
print(robot.state()["move"])
```

연결 방법:

| 호출 | 언제 |
|---|---|
| `md.connect(ssh="microduck@<IP>")` | PC에서. `ssh -N -L 127.0.0.1:<빈포트>:/run/robotd.sock`을 대신 실행 (비밀번호·키는 평소 ssh 그대로) |
| `md.connect(tcp="127.0.0.1:9000")` | 직접 연 TCP 터널(`ssh -N -L 9000:/run/robotd.sock …`) 또는 mock |
| `md.connect(path="/tmp/robotd.sock")` | 리눅스·macOS의 소켓 터널(`ssh -L /tmp/robotd.sock:/run/robotd.sock …`) |
| `md.connect()` | 환경 변수 `MICRODUCK_SSH` / `MICRODUCK_TCP` / `MICRODUCK_SOCKET`, 없으면 로봇 위의 `/run/robotd.sock` |

`connect()`를 부르지 않으면 첫 호출 때 `md.connect()`가 자동으로 실행됩니다.

## Playground 코드 그대로 쓰기 (`await`)

오래 걸리는 함수(`robot.start`, `robot.do`, `robot.sit`, `robot.rest`, `sim.wait`, `sim.step`, `md.rpc`, `md.record`, `md.frame`)는 **두 방식 모두** 됩니다.

- 일반 스크립트: 블록되고 값을 돌려줍니다. `robot.start()`
- 이벤트 루프 안(`asyncio.run(main())`, Jupyter): awaitable을 돌려줍니다. `await robot.start()`

Playground 코드를 **그대로** 실행하려면 `run` 명령을 씁니다. top-level `await`를 허용하고 `import microduck`을 이 패키지로 연결합니다.

```powershell
microduck-real --ssh microduck@192.168.1.42 run my_playground_code.py
```

코드 안에서 `md.__name__ == "microduck_real"`이면 실물입니다. Playground 예제 목록의 「5. 실물 연결」 그룹이 이 방식으로 쓴 예제입니다.

직접 스크립트로 쓰려면 Playground 코드를 `async def main():`으로 감싸고 `asyncio.run(main())`만 붙이면 됩니다. 첫 두 줄의 import만 `microduck` → `microduck_real`로 바꿉니다. Jupyter에서는 top-level `await`가 되므로 감쌀 필요도 없습니다. (주의: 이벤트 루프 안에서 `await` 없이 부르면 아무 일도 일어나지 않습니다.)

## API

| 이름 | 실물 동작 |
|---|---|
| `robot.start()` | `robot.enable {"on": true}`, 정책이 구동할 때까지 대기. `"walk"` 등 반환 |
| `robot.move(vx, vy=0, vyaw=0)` | `robot.move` 알림. **0이 아니면 `keepalive_hz`(기본 10 Hz)로 자동 재전송** |
| `robot.stop()` | 재전송 중단 + `robot.stop` 요청 |
| `robot.head(neck_pitch, head_pitch, head_yaw, head_roll)` | `robot.head` 알림 |
| `robot.look(x, y, z, neck_pitch=0)` | `robot.look` 요청 (몸통 좌표, m) |
| `robot.pose(z, roll, pitch, active=True)` | `robot.pose` 알림. 학습 범위(z −0.025…0.010, roll·pitch ±0.26)로 **잘라내고 경고** |
| `robot.mouth(open)` | `robot.mouth` 알림 |
| `robot.do(skill)`, `robot.skills()` | `robot.do` / `robot.skills`. 스킬 이름은 로봇 기준(예: `kick_left`, `roulade`, `ground_pick`, `sit_toggle`) |
| `robot.sit()` = `robot.stand()` | `robot.do("sit_toggle")` (토글) |
| `robot.relax()`, `robot.rest()` | 토크 OFF / 쉬는 자세 |
| `robot.state()` | 구독 중인 `robot.state` 최신 프레임(robotd 원래 형식: `t`, `move`, `head`, `policy`, `safety`, `loop`, `joints`, `odom` …) |
| `robot.joints()`, `robot.velocities()` | 관절 15개(입 포함) 이름 → 값 |
| `robot.health()`, `robot.battery()` | `robot.health` 요청 |
| `robot.mode()` | `robot.mode` 요청 |
| `sim.wait(s)`, `sim.step(n)`, `sim.time()` | 실제 시간(`step`은 n×20 ms) |
| `md.rpc(method, params)` | 원시 JSON-RPC. 응답 전체(dict) 반환. 알림 메서드는 `{"jsonrpc":"2.0","result":None}`. **재전송 없음** |
| `md.record(seconds, keys)` | `robot.state` 프레임을 모아 `{키: [값…]}`. Playground와 같은 키: `t`(robotd 시각) `cmd_vx` `cmd_vy` `cmd_wz`(요청) `vx` `vy` `wz`(적용된 명령, 측정값 아님) `x` `y`(odometry) `pitch` `roll` `yaw`(도) `fallen`. 그 밖에 `vyaw` `vx_cmd`… `hz` `limited_by`, 관절 이름, 점 경로(`move.applied.0`) |
| `md.plot`, `md.bar` | matplotlib (없으면 요약 출력). **블록하지 않고**, 프로그램이 끝날 때 로봇을 멈춘 뒤 한꺼번에 표시(`md.show()`로 앞당김). 한글 글꼴 자동 선택 |
| `md.Connection` | 저수준 연결: `call`, `request`, `notify`, `wait_state`, `add_listener` |

실물에 없는 기능(`sim.push`, `sim.scene`, `robot.fk`, `robot.tof`, `robot.emotion`, `md.Env`, `md.train_ppo`, `md.deploy` …)은 이유를 담은 `NotImplementedError`를 냅니다. `sim.reset()`은 경고만 하고 넘어갑니다.

`pitch`/`roll`은 `safety.gravity`(몸통 좌표의 중력 방향)에서 계산합니다. 부호 규약은 실물에서 확인이 필요합니다.

## 안전 장치

- 프로그램이 끝나거나 Ctrl+C·예외로 죽으면 `atexit`에서 `robot.stop`을 보냅니다. 프로세스가 강제 종료돼도 재전송이 멈추므로 robotd의 데드맨이 0.5초 안에 로봇을 세웁니다.
- 실행 전에 로봇의 게임패드 데몬을 멈추세요: `sudo systemctl stop padd` (끝나면 `start`).

## 로봇 없이 연습: 가짜 robotd

```powershell
python -m microduck_real.mock --port 9077
```

```python
md.connect(tcp="127.0.0.1:9077")
```

mock은 알림 무응답, 모르는 메서드·파라미터 거절, `robot.enable` 램프, 500 ms 데드맨, `robot.subscribe` 스트림을 흉내 냅니다. 물리는 장난감 수준(속도 적분)입니다.

## 명령줄

```powershell
microduck-real --ssh microduck@192.168.1.42 health
```

```powershell
microduck-real --tcp 127.0.0.1:9077 monitor --hz 5
```

```powershell
microduck-real --tcp 127.0.0.1:9077 rpc robot.do '{\"skill\": \"roulade\"}'
```

```powershell
microduck-real --tcp 127.0.0.1:9077 run real_hello.py
```

## 테스트

```powershell
cd python; python -m unittest discover -s tests -v
```

## 라이선스

Apache-2.0. 프로토콜 이름과 필드는 공개된 microDuck 소스(`duck-ipc-proto`, `docs/design/robotd-design.md`)를 따랐습니다.
