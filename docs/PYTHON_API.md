# Playground Python API (`microduck` 모듈)

Playground(`playground.html`)는 Pyodide(브라우저 안의 CPython 3.13)를 **메인 스레드**에서 실행하고,
같은 페이지에 내장된 microDuck 시뮬레이터를 직접 조종합니다. 시간이 걸리는 동작은 모두 `async`이며
코드 최상위에서 바로 `await` 할 수 있습니다(`asyncio.run` 불필요).

```python
import microduck as md
from microduck import robot, sim

await robot.start()          # 토크 ON → 2초 홈 램프 → 정책 ON
robot.move(0.2)              # 전진 0.2 m/s
await sim.wait(3)            # 시뮬레이션 시간 3초 진행
robot.stop()
print(robot.state()["vel"])
```

규칙
- `await` 없이 오래 도는 순수 계산 루프는 화면을 멈춥니다. 긴 루프 안에서는 가끔 `await md.frame()`(한 프레임 양보) 또는 `await sim.wait(...)`를 넣습니다.
  브리지 함수가 `await` 없이 10초 넘게 연속 호출되면 `RuntimeError`로 중단됩니다.
- ■ 정지 버튼을 누르면 다음 `await` 지점에서 `md.Stopped` 예외로 멈춥니다.
- `numpy`를 import 하면 자동 설치됩니다. matplotlib 대신 `md.plot()`을 씁니다.
- 각도는 rad, 길이는 m, 속도는 m/s, rad/s. 실행할 때마다 시뮬레이터는 **리셋되지 않습니다**(필요하면 `sim.reset()`).

## sim — 세계(world)

| 함수 | 설명 |
|---|---|
| `sim.reset(pose="stand")` | 로봇을 원점에 다시 세움(`"sit"` 가능). 정책 상태는 유지 |
| `sim.scene(name)` / `sim.scenes()` | 장면 변경 / 목록: `flat` `rough` `slope` `steps` `ice` `soccer` `obstacles` `quake` `seesaw` |
| `sim.variant(name)` / `sim.variants()` | 로봇 모델: `groundcontact`(기본) `walk` `groundcontact_backlash` `walk_backlash` `rollers` `rollers_backlash` |
| `await sim.wait(seconds)` | 시뮬레이션이 실시간(속도 배율 반영)으로 `seconds` 만큼 흐를 때까지 대기 |
| `await sim.step(n=1)` | 즉시 n틱(1틱 = 20 ms 제어 + 5 ms 물리 ×4) 진행. 렌더링 없이 빠름 |
| `sim.time()` | 제어기 시간(초) |
| `sim.pause()` / `sim.resume()` / `sim.speed(x)` | 일시정지 / 재개 / 속도 배율(0.1–4) |
| `sim.push(vx, vy)` | 몸통에 속도 충격(m/s) 추가 |
| `sim.force(fx, fy, fz=0, duration=0.1)` | 몸통에 힘(N)을 duration초 동안 |
| `sim.domain_randomize()` / `sim.clear_randomization()` | 학습 범위의 도메인 랜덤화 적용(반환: 적용값 dict) / 해제 |
| `sim.gravity(scale)` `sim.payload(kg)` `sim.floor_friction(mu)` | 중력 배율, 몸통 추가 질량, 바닥 마찰 |
| `sim.actuator("bam" \| "pd")` | 서보 모델: BAM M6 / 이상적 PD |
| `sim.follow(on=True)` | 카메라가 로봇을 따라감 |
| `sim.panel(id)` | 오른쪽 패널 열기: `control` `scenario` `joints` `circuit` `telemetry` `program` `rl` |

## robot — robotd 명령 (실물 JSON-RPC와 같은 의미)

| 함수 | 설명 |
|---|---|
| `await robot.start()` | 토크 ON + 2초 홈 램프 + 정책 ON (실물 Start 버튼 두 번) |
| `robot.mode()` | `off` `homing` `hold` `policy` `manual` `limp` |
| `robot.move(vx, vy=0, vyaw=0)` | 보행 속도 명령. 한계 vx −0.3–0.4, vy ±0.3, vyaw ±1.0 (EMA α=0.2로 부드럽게 반영) |
| `robot.stop()` | 속도 0 |
| `robot.head(neck_pitch=0, head_pitch=0, head_yaw=0, head_roll=0)` | 머리 오프셋(rad, 홈 자세 기준). 한계 ±1.1, ±1.1, ±1.4, ±0.31 |
| `robot.look(x, y, z)` | 몸통 좌표계 점(m)을 머리 카메라가 바라보도록 IK 후 적용, 각도 dict 반환 |
| `robot.pose(z=0, roll=0, pitch=0)` | 몸통 높이/기울기 명령. z ±0.03 m, roll·pitch ±0.17 rad |
| `robot.mouth(open)` | 입 0(닫힘)–1(열림) |
| `await robot.do(skill)` | 스킬 실행 후 끝날 때까지 대기, 성공 여부 bool. `kick_left` `kick_right` `ground_pick` `roulade` |
| `await robot.sit()` / `await robot.stand()` | 앉기 / 일어서기 (완료까지 대기) |
| `await robot.emotion(name)` / `robot.emotions()` | 감정 키프레임 재생(끝까지 대기) / 이름 목록: angry curious defiant devastated excited impatient laugh mmh mock no sad yes yes_fast |
| `robot.relax()` | 토크 OFF(힘 빠짐) |
| `await robot.rest()` | 2초 동안 휴식 자세로 이동 후 토크 OFF |
| `robot.manual()` | 정책을 끄고 관절 직접 제어 모드 |
| `robot.set_joints({"left_knee": 0.3, ...})` | manual 모드의 목표 관절각(rad, 절대값) |
| `robot.enable_policy()` | manual/hold → 정책 ON |
| `robot.state()` | 상태 dict (아래) |
| `robot.joints()` / `robot.velocities()` | 관절 이름 → 각도 / 각속도 |
| `robot.JOINTS`, `robot.HOME` | 14개 관절 이름 리스트 / 홈(기본) 자세 dict |
| `robot.fk(q=None)` | 몸통 좌표계 위치 dict: `left_foot` `right_foot` `mouth` `camera` (q=None이면 현재 자세, dict 또는 14개 리스트) |
| `robot.leg_ik(side, target)` | 발(`"left"`/`"right"`)을 몸통 좌표계 target[x,y,z]로 → `{"q": {...}, "err": m}` |
| `robot.tof()` | 8×8 ToF 거리(m) 리스트의 리스트, 측정 없음은 `None` |
| `robot.observation()` / `robot.last_action()` | 정책 입력 obs[61] / 마지막 action[14] |
| `robot.rewards()` | Velocity 태스크 보상항 현재값 dict (+ `total`, `episode_return`) |
| `robot.battery()` | `{"v", "i", "soc"}` |

`robot.state()` 키: `t` `mode` `policy`(현재 정책 이름) `sit` `skill` `emotion` `fallen`
`cmd`[vx,vy,wz] `vel`[vx,vy,wz](몸통 좌표) `rpy`[roll,pitch,yaw](도) `pos`[x,y,z] `gyro`[3] `gravity`[3]
`joints`(dict) `targets`(dict) `contacts`{"left","right"} `battery`{"v","i","soc"}

## md — 유틸리티

| 함수 | 설명 |
|---|---|
| `await md.rpc(method, params={})` | 실물 robotd JSON-RPC 흉내: `robot.init` `robot.enable` `robot.move` `robot.stop` `robot.head` `robot.look` `robot.pose` `robot.mouth` `robot.do` `robot.relax` `robot.rest` `robot.state` `robot.health`. 실물처럼 `robot.enable`은 홈 램프 뒤 정책까지 켜고, `robot.move`는 500 ms 안에 다시 보내지 않으면 멈춤(데드맨). 알림(`move` `head` `pose` `mouth`)의 `result`는 `None` |
| `await md.record(seconds, keys)` | 실시간으로 기록 → `{key: [값...]}`. 키: `t` `vx` `vy` `wz` `cmd_vx` `cmd_vy` `cmd_wz` `roll` `pitch` `yaw`(도) `x` `y` `z` `batt_v` `batt_i` `soc` `reward` + 관절 이름(각도) + `"dq:관절"` `"target:관절"` + `"contact:left"` `"contact:right"`(0/1) |
| `md.plot(data, x="t", y=None, title="")` | 선 그래프. data는 record 결과 dict(y 생략 시 x 외 전부) 또는 숫자 리스트 |
| `md.bar(dict, title="")` | 막대 그래프 |
| `await md.frame()` | 한 화면 프레임 양보 |
| `md.Env(task="balance", render=True, episode_s=10, dr=True, push_max=0.15, action_scale=0.5)` | 강화학습 환경. `task`: `balance` `head` `walk` |
| `env.reset()` → obs | obs: 61개 float 리스트 |
| `env.step(action)` → `(obs, reward, done, info)` | action 14개(−3–3), info `{"t", "timeout", "fallen"}` |
| `env.close()` | render=True 환경 종료(시뮬레이터 정상 루프 복귀) |
| `await md.rollout(env, policy, seconds=5, realtime=True)` | policy(obs)→action 으로 한 에피소드, `{"return", "steps", "fell"}` |
| `md.deploy(policy, action_scale=0.5, label="python")` | Python 함수 policy(obs61)→action14 를 robotd walk 슬롯에 배포(매 틱 호출) |
| `md.undeploy()` | 기본 velstand 정책으로 복귀 |
| `await md.train_ppo(task="balance", iters=100, envs=16, lr=5e-4, hidden=(128, 64), on_progress=None)` | Web Worker PPO 학습. on_progress(dict: it, meanReturn, meanLen, sps, kl, std) → 정책 객체 |
| `md.deploy_ppo(policy)` | train_ppo 결과를 walk 슬롯에 배포 |
| `md.REWARD_TERMS` | 보상항 이름·가중치·식 리스트 |
| `md.Stopped` | 정지 버튼 예외 |

관측 obs[61] 배치: `0–2` gyro, `3–5` projected gravity, `6–19` q−home, `20–33` q̇, `34–47` 이전 action, `48–60` command(0–2 twist, 3–6 head, 9–11 body z/roll/pitch).
관절 순서(14): left_hip_yaw, left_hip_roll, left_hip_pitch, left_knee, left_ankle, neck_pitch, head_pitch, head_yaw, head_roll, right_hip_yaw, right_hip_roll, right_hip_pitch, right_knee, right_ankle.
