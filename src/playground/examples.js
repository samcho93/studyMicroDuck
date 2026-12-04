// Playground examples (ids are listed in docs/EXAMPLES.md and linked from lessons as playground.html?ex=<id>).
export const GROUPS = [
  ['basics', '1. 기본 동작'],
  ['sensors', '2. 센서·데이터'],
  ['control', '3. 기구학·제어'],
  ['rl', '4. 강화학습'],
  ['real', '5. 실물 연결'],
];

export const EXAMPLES = [
  // ------------------------------------------------------------------ basics
  { id: 'hello', group: 'basics', title: '첫 걸음', desc: '정책을 켜고 앞으로 걷다가 멈춥니다.', code: `import microduck as md
from microduck import robot, sim

print("상태:", robot.mode())
await robot.start()            # 토크 ON → 홈 램프 → 정책 ON
print("상태:", robot.mode())

robot.move(0.3)                # 앞으로 0.3 m/s (정지 상태에서 출발하려면 약 0.25 이상)
await sim.wait(3)              # 시뮬레이션 시간 3초
robot.stop()
await sim.wait(1)

s = robot.state()
print(f"위치 x={s['pos'][0]:.2f} m, y={s['pos'][1]:.2f} m")
` },
  { id: 'walk-square', group: 'basics', title: '사각형 경로 주행', desc: '직진과 90° 회전을 네 번 반복합니다. 회전은 yaw 각도를 보며 멈춥니다.', code: `import math
from microduck import robot, sim

def yaw():
    return robot.state()["rpy"][2]

def angle_diff(a, b):
    return (a - b + 180) % 360 - 180

await robot.start()
for i in range(4):
    robot.move(0.3)                # 직진 (걷는 중에는 회전으로 바로 넘어갈 수 있음)
    await sim.wait(2.5)
    target = yaw() + 90
    robot.move(0.05, 0, 1.0)       # 걸음을 유지한 채 왼쪽으로 회전
    while abs(angle_diff(yaw(), target)) > 8:
        await sim.wait(0.05)
    x, y, _ = robot.state()["pos"]
    print(f"{i + 1}번째 변 완료: ({x:.2f}, {y:.2f}) yaw={yaw():.0f}°")
` },
  { id: 'turn-in-place', group: 'basics', title: '제자리 회전', desc: '회전 속도 명령(vyaw)과 실제 측정 각속도(gyro z)를 비교합니다.', code: `import microduck as md
from microduck import robot, sim

await robot.start()
robot.move(0.3)                               # velstand 는 정지 상태에서 순수 회전 명령만으로는
await sim.wait(0.8)                           # 걷기 시작하지 않으므로 먼저 걸음을 시작
for w in [0.3, 0.6, 1.0, -0.6]:
    robot.move(0, 0, w)
    await sim.wait(1.0)                       # 명령 EMA가 수렴할 시간
    d = await md.record(2.0, ["wz"])
    mean = sum(d["wz"]) / len(d["wz"])
    print(f"명령 {w:+.1f} rad/s → 측정 평균 {mean:+.2f} rad/s")
robot.stop()
` },
  { id: 'head-nod', group: 'basics', title: '머리 끄덕이기', desc: '사인파로 머리 pitch와 yaw를 움직입니다.', code: `import math
from microduck import robot, sim

await robot.start()
t0 = sim.time()
while sim.time() - t0 < 6:
    t = sim.time() - t0
    robot.head(head_pitch=0.35 * math.sin(2 * math.pi * 1.0 * t),     # 1 Hz 끄덕
               head_yaw=0.6 * math.sin(2 * math.pi * 0.25 * t))        # 0.25 Hz 좌우
    await sim.wait(0.02)
robot.head()                                   # 0으로 복귀
print("끝")
` },
  { id: 'mouth', group: 'basics', title: '입(부리) 열기', desc: 'robot.mouth(0~1)로 부리를 열고 닫습니다. 단계별 열기 → 빠른 딱딱 → 말하는 흉내 순서입니다. 시뮬레이터에서는 화면에만 보이고 물리에는 영향이 없습니다.', code: `import math
import random
from microduck import robot, sim

# robot.mouth(x): 0 = 닫힘(-5°, 살짝 꽉 묾) … 1 = 활짝(30°).  각도 = -5° + 35° × x
await robot.start()
await sim.wait(0.5)

# 1) 단계별로 열기
for x in (0.25, 0.5, 0.75, 1.0):
    robot.mouth(x)
    print(f"mouth({x:.2f}) → 약 {-5 + 35 * x:.0f}°")
    await sim.wait(0.6)
robot.mouth(0)
await sim.wait(0.6)

# 2) 빠르게 딱딱 (0.15초 간격)
for _ in range(6):
    robot.mouth(1)
    await sim.wait(0.15)
    robot.mouth(0)
    await sim.wait(0.15)

# 3) 말하는 흉내: 음절마다 열림 정도를 무작위로, 머리도 살짝 끄덕
random.seed(1)
t0 = sim.time()
while sim.time() - t0 < 3:
    t = sim.time() - t0
    robot.mouth(random.uniform(0.3, 1.0) if random.random() < 0.7 else 0)
    robot.head(head_pitch=0.08 * math.sin(2 * math.pi * 2 * t))
    await sim.wait(0.12)

robot.mouth(0)
robot.head()
print("끝")
` },
  { id: 'body-pose', group: 'basics', title: '몸통 높이·기울기', desc: 'robot.pose 로 몸통을 낮추고 기울입니다(정지 상태에서 velstand가 따라감).', code: `from microduck import robot, sim

await robot.start()
poses = [
    ("낮게",     dict(z=-0.03)),
    ("높게",     dict(z=0.01)),
    ("앞으로 숙임", dict(pitch=0.15)),
    ("뒤로 젖힘", dict(pitch=-0.15)),
    ("왼쪽 기울임", dict(roll=0.15)),
    ("원위치",   dict()),
]
for name, p in poses:
    robot.pose(**p)
    await sim.wait(1.5)
    s = robot.state()
    print(f"{name:8s} z={s['pos'][2]*100:5.1f} cm  roll={s['rpy'][0]:+5.1f}°  pitch={s['rpy'][1]:+5.1f}°")
` },
  { id: 'look-at', group: 'basics', title: '시선 추적 (look-at IK)', desc: '몸통 앞 0.5 m에서 원을 그리는 점을 머리 카메라가 바라봅니다.', code: `import math
from microduck import robot, sim

await robot.start()
t0 = sim.time()
while sim.time() - t0 < 8:
    a = 2 * math.pi * 0.25 * (sim.time() - t0)
    target = [0.5, 0.25 * math.cos(a), 0.15 + 0.12 * math.sin(a)]   # 몸통 좌표계 [m]
    h = robot.look(*target)
    await sim.wait(0.04)
print("마지막 머리 각:", {k: round(v, 2) for k, v in h.items()})
robot.head()
` },
  { id: 'skills', group: 'basics', title: '스킬 모음', desc: '스킬 정책(킥, ground pick)과 앉기·서기를 차례로 실행합니다.', code: `from microduck import robot, sim

await robot.start()
for skill in ["kick_left", "kick_right", "ground_pick"]:
    ok = await robot.do(skill)
    print(f"{skill:12s} → {'완료' if ok else '거부됨'}")
    await sim.wait(1.0)

print("앉기:", await robot.sit())
await sim.wait(1.5)
print("서기:", await robot.stand())
` },
  { id: 'emotions', group: 'basics', title: '감정 쇼', desc: '감정 키프레임 애니메이션(머리·몸통·입)을 연속 재생합니다.', code: `from microduck import robot, sim

await robot.start()
print("사용 가능한 감정:", robot.emotions())
for name in ["curious", "yes", "no", "excited", "sad", "laugh"]:
    print("▶", name)
    await robot.emotion(name)
    await sim.wait(0.4)
` },
  { id: 'dance', group: 'basics', title: '안무 시퀀스', desc: '시간표(timeline)에 동작을 적고 차례로 실행하는 작은 안무 엔진입니다.', code: `import math
from microduck import robot, sim

async def sway(seconds, freq=1.0):
    t0 = sim.time()
    while sim.time() - t0 < seconds:
        t = sim.time() - t0
        robot.head(head_roll=0.25 * math.sin(2 * math.pi * freq * t), head_yaw=0.4 * math.sin(math.pi * freq * t))
        robot.mouth(max(0.0, math.sin(4 * math.pi * freq * t)))
        await sim.wait(0.02)
    robot.head(); robot.mouth(0)

async def step(vx=0.0, vy=0.0, w=0.0, sec=1.0):
    robot.move(vx, vy, w); await sim.wait(sec); robot.stop()

timeline = [
    ("인사", robot.emotion, ("yes",)),
    ("흔들기", sway, (3.0,)),
    ("앞으로", step, (0.3, 0, 0, 1.5)),
    ("돌며 걷기", step, (0.1, 0, 1.0, 4.0)),
    ("신남", robot.emotion, ("excited",)),
]
await robot.start()
for name, fn, args in timeline:
    print(f"[{sim.time():5.1f}s] {name}")
    await fn(*args)
print("🎉 끝")
` },
  // ------------------------------------------------------------------ sensors
  { id: 'state-print', group: 'sensors', title: '상태 읽기', desc: 'robot.state() 가 돌려주는 값을 보기 좋게 출력합니다.', code: `from microduck import robot, sim

await robot.start()
robot.move(0.3)
await sim.wait(2)
s = robot.state()
for k in ["t", "mode", "policy", "sit", "skill", "fallen"]:
    print(f"{k:8s}: {s[k]}")
print("cmd     :", [round(v, 3) for v in s["cmd"]], "(vx, vy, ωz)")
print("vel     :", [round(v, 3) for v in s["vel"]], "(몸통 좌표계)")
print("rpy (°) :", [round(v, 1) for v in s["rpy"]])
print("pos (m) :", [round(v, 3) for v in s["pos"]])
print("gravity :", [round(v, 3) for v in s["gravity"]], "← 몸통에서 본 중력 방향")
print("contacts:", s["contacts"])
print("battery :", {k: round(v, 2) for k, v in s["battery"].items()})
print()
print("관절 (rad):  현재 / 목표")
for name, q in s["joints"].items():
    print(f"  {name:16s} {q:+.3f} / {s['targets'][name]:+.3f}")
robot.stop()
` },
  { id: 'imu-plot', group: 'sensors', title: '자세(IMU) 그래프', desc: '서 있는 로봇을 옆에서 밀고 roll/pitch 응답을 기록합니다.', code: `import microduck as md
from microduck import robot, sim

await robot.start()
await sim.wait(1)
async def push_later():
    await sim.wait(1.0)
    sim.push(0.0, 0.25)          # 옆(+y)으로 0.25 m/s
    await sim.wait(1.5)
    sim.push(0.2, 0.0)           # 앞으로

import asyncio
task = asyncio.ensure_future(push_later())
d = await md.record(5, ["t", "roll", "pitch"])
await task
md.plot(d, title="push 후 자세 응답 (도)")
print(f"최대 |roll| = {max(map(abs, d['roll'])):.1f}°, 최대 |pitch| = {max(map(abs, d['pitch'])):.1f}°")
` },
  { id: 'velocity-tracking', group: 'sensors', title: '속도 추종', desc: '계단 모양 속도 명령에 대해 명령(cmd_vx)과 실제(vx)를 함께 그립니다.', code: `import asyncio
import microduck as md
from microduck import robot, sim

await robot.start()
async def profile():
    for v in [0.3, 0.15, 0.35, -0.15, 0.0, 0.0]:
        robot.move(v)
        await sim.wait(2)
task = asyncio.ensure_future(profile())
d = await md.record(12, ["t", "cmd_vx", "vx"])
await task
md.plot(d, title="명령 vs 실제 전진 속도 [m/s]")
err = [abs(a - b) for a, b in zip(d["cmd_vx"], d["vx"])]
print(f"평균 추종 오차 {sum(err)/len(err):.3f} m/s")
` },
  { id: 'gait-contacts', group: 'sensors', title: '발 접촉 패턴', desc: '걸을 때 왼발·오른발 접촉을 기록해 걸음 주기를 계산합니다.', code: `import microduck as md
from microduck import robot, sim

await robot.start()
robot.move(0.3)
await sim.wait(1.5)
d = await md.record(4, ["t", "contact:left", "contact:right"])
robot.stop()

d["right(+1.2)"] = [v + 1.2 for v in d.pop("contact:right")]
md.plot(d, title="발 접촉 (1 = 접지)")

# 왼발이 땅에 닿는 순간(0→1) 사이 간격 = 걸음 주기
L = d["contact:left"]; t = d["t"]
touch = [t[i] for i in range(1, len(L)) if L[i - 1] == 0 and L[i] == 1]
if len(touch) > 1:
    periods = [b - a for a, b in zip(touch, touch[1:])]
    print(f"걸음 주기 ≈ {sum(periods)/len(periods):.2f} s ({len(touch)}회 접지)")
else:
    print("접지 이벤트가 충분하지 않습니다")
` },
  { id: 'battery', group: 'sensors', title: '배터리 관찰', desc: '걷기와 서기에서 팩 전압·전류를 비교합니다. (속도 4×로 빠르게)', code: `import asyncio
import microduck as md
from microduck import robot, sim

await robot.start()
sim.speed(4)
async def plan():
    await sim.wait(4); robot.move(0.35)
    await sim.wait(8); robot.stop()
task = asyncio.ensure_future(plan())
d = await md.record(16, ["t", "batt_v", "batt_i"])
await task
sim.speed(1)
md.plot(d, y=["batt_v"], title="팩 전압 [V]")
md.plot(d, y=["batt_i"], title="팩 전류 [A]")
b = robot.battery()
print(f"현재 {b['v']:.2f} V, {b['i']:.2f} A, SOC {b['soc']*100:.1f}%")
` },
  { id: 'tof-scan', group: 'sensors', title: 'ToF 거리 맵', desc: '장애물 장면에서 머리의 8×8 ToF 센서 거리 행렬을 출력합니다.', code: `from microduck import robot, sim

sim.scene("obstacles")
await robot.start()
await sim.wait(1)

def show(rows):
    for r in rows:
        print(" ".join("  -- " if v is None else f"{v:4.2f}" for v in r))

for yaw in [0.0, 0.6, -0.6]:
    robot.head(head_yaw=yaw)
    await sim.wait(0.8)
    print(f"\\n머리 yaw {yaw:+.1f} rad 에서의 ToF [m]")
    rows = robot.tof()
    show(rows)
    vals = [v for r in rows for v in r if v is not None]
    print("최소 거리:", round(min(vals), 2) if vals else "없음")
robot.head()
` },
  // ------------------------------------------------------------------ control
  { id: 'fk-feet', group: 'control', title: '순기구학', desc: '홈 자세와 무릎을 굽힌 자세에서 발 위치(몸통 좌표계)를 계산합니다.', code: `from microduck import robot

def fmt(p):
    return "(" + ", ".join(f"{v*100:+6.1f}" for v in p) + ") cm"

home = robot.fk(robot.HOME)
print("홈 자세")
for k, p in home.items():
    print(f"  {k:10s} {fmt(p)}")

bent = dict(robot.HOME)
bent["left_hip_pitch"] -= 0.3
bent["left_knee"] += 0.6
bent["left_ankle"] -= 0.3
f = robot.fk(bent)
dz = (f["left_foot"][2] - home["left_foot"][2]) * 100
print(f"\\n왼무릎을 굽히면 왼발 높이 변화: {dz:+.1f} cm")
w = abs(home["left_foot"][1] - home["right_foot"][1]) * 100
print(f"두 발 사이 폭: {w:.1f} cm")
` },
  { id: 'leg-ik', group: 'control', title: '다리 IK로 발 들기', desc: 'manual 모드에서 왼발을 IK로 2 cm 들었다 내립니다. (넘어지지 않게 오른발로 지지)', code: `from microduck import robot, sim

await robot.start()
home = robot.fk()
left = home["left_foot"]
robot.manual()
for dz in [0.0, 0.01, 0.02, 0.01, 0.0]:
    target = [left[0], left[1], left[2] + dz]
    sol = robot.leg_ik("left", target)
    robot.set_joints({k: v for k, v in sol["q"].items() if k.startswith("left_")})
    await sim.wait(0.6)
    print(f"dz={dz*100:.0f} cm  IK 오차 {sol['err']*1000:.2f} mm  기울기 roll={robot.state()['rpy'][0]:+.1f}°")
robot.enable_policy()
` },
  { id: 'manual-squat', group: 'control', title: '수동 스쿼트 실험', desc: '정책 없이(manual 모드) 고관절·무릎·발목을 1 : 2 : 1 로 굽히면 얼마나 버티는지 시험하고, 정책이 같은 동작(robot.pose)을 할 때와 비교합니다.', code: `import math
from microduck import robot, sim

H = robot.HOME

async def manual_squat(depth):
    """depth[rad] 만큼 무릎을 굽히는 스쿼트를 2초 동안 한 번 (정책 OFF)"""
    sim.reset()
    await robot.start()
    robot.manual()
    zmin = 1.0
    t0 = sim.time()
    while sim.time() - t0 < 2.0:
        s = 0.5 - 0.5 * math.cos(math.pi * (sim.time() - t0))       # 0 → 1 → 0
        q = {}
        for side, sign in [("left", 1), ("right", -1)]:            # 좌우는 거울 대칭(부호 반대)
            q[f"{side}_hip_pitch"] = H[f"{side}_hip_pitch"] - sign * 0.5 * depth * s
            q[f"{side}_knee"] = H[f"{side}_knee"] + sign * depth * s
            q[f"{side}_ankle"] = H[f"{side}_ankle"] - sign * 0.5 * depth * s
        robot.set_joints(q)
        zmin = min(zmin, robot.state()["pos"][2])
        await sim.wait(0.02)
    await sim.wait(1.0)
    return zmin, robot.state()["fallen"]

for depth in [0.0, 0.05, 0.1]:          # 0.0 = 굽히지 않고 manual 로 버티기만
    zmin, fell = await manual_squat(depth)
    print(f"정책 OFF, 무릎 {depth:.2f} rad → 최저 {zmin*100:.1f} cm, {'넘어짐' if fell else '버팀'}")

# 같은 '앉았다 일어서기'를 정책에게 맡기기: 몸통 높이 명령
sim.reset()
await robot.start()
z0 = robot.state()["pos"][2]
robot.pose(z=-0.03); await sim.wait(2.0)
z_low = robot.state()["pos"][2]
robot.pose(z=0.0); await sim.wait(1.5)
print(f"정책 ON, robot.pose(z=-0.03): {z0*100:.1f} → {z_low*100:.1f} cm, 넘어짐: {robot.state()['fallen']}")
print("→ 정책 없이 관절 목표만 주면 작은 기울기도 되잡지 못해 넘어집니다. 정책은 IMU를 보며 매 20 ms 균형을 잡습니다.")
` },
  { id: 'tilt-feedback', group: 'control', title: '경사 보정 피드백', desc: '경사로를 오르며 몸통 pitch 를 P 제어로 보정합니다.', code: `import asyncio
import microduck as md
from microduck import robot, sim

sim.scene("slope")
await robot.start()
KP = 0.8                       # pitch 오차(rad) → body pitch 명령 이득
async def controller():
    while True:
        pitch = robot.state()["rpy"][1] * 3.14159 / 180
        robot.pose(pitch=max(-0.17, min(0.17, -KP * pitch)))
        await sim.wait(0.04)

robot.move(0.3)
ctl = asyncio.ensure_future(controller())
d = await md.record(10, ["t", "pitch", "z"])
ctl.cancel(); robot.stop(); robot.pose()
md.plot(d, y=["pitch"], title="몸통 pitch [°] (P 보정)")
print(f"주행 거리 {robot.state()['pos'][0]:.2f} m")
` },
  { id: 'obstacle-avoid', group: 'control', title: '장애물 회피', desc: 'ToF 는 아래쪽 칸이 바닥을 봅니다. 평지에서 칸별 바닥 거리를 먼저 재고, 바닥보다 확실히 가까운 칸을 장애물로 판단해 회전합니다.', code: `from microduck import robot, sim

# 1) 평지에서 바닥까지의 거리(칸별 기준값) 보정
sim.scene("flat")
await robot.start()
await sim.wait(1)
base = robot.tof()

def obstacle_ahead(rows, ratio=0.8):
    """가운데 4열에서 바닥 기준값보다 ratio 배 이상 가까운 칸이 있으면 True"""
    for r in range(8):
        for c in range(2, 6):
            v, b = rows[r][c], base[r][c]
            if v is not None and (b is None or v < ratio * b) and v < 0.6:
                return True
    return False

# 2) 장애물 코스 주행
sim.scene("obstacles")
await robot.start()
robot.move(0.3)
await sim.wait(0.8)
turns = 0
t0 = sim.time()
while sim.time() - t0 < 25:
    if obstacle_ahead(robot.tof()):
        robot.move(0.05, 0, 1.0)        # 걸음을 유지하며 회전
        turns += 1
    else:
        robot.move(0.3, 0, 0)
    if robot.state()["fallen"]:
        print("넘어짐!"); break
    await sim.wait(0.1)
robot.stop()
x, y, _ = robot.state()["pos"]
print(f"최종 위치 ({x:.2f}, {y:.2f}), 회피 판단 {turns}회")
` },
  { id: 'push-recovery', group: 'control', title: '외란 회복 실험', desc: '옆 방향 push 크기를 키워 가며 넘어지는 한계를 찾습니다.', code: `from microduck import robot, sim

await robot.start()
results = {}
for v in [0.3, 0.6, 0.9, 1.2, 1.5]:
    sim.reset()
    await robot.start()
    await sim.wait(1.0)
    sim.push(0, v)
    fell = False
    t0 = sim.time()
    while sim.time() - t0 < 3:
        if robot.state()["fallen"] or robot.mode() == "limp":
            fell = True
        await sim.wait(0.05)
    results[v] = fell
    print(f"push {v:.1f} m/s → {'넘어짐' if fell else '버팀'}")
import microduck as md
md.bar({f"{k} m/s": (1 if f else 0) for k, f in results.items()}, title="낙상 여부 (1=넘어짐)")
sim.reset()
` },
  { id: 'scenario-tour', group: 'control', title: '장면 순회', desc: '여러 장면에서 같은 전진 명령을 주고 이동 거리와 낙상 여부를 비교합니다.', code: `from microduck import robot, sim

report = []
for scene in ["flat", "rough", "ice", "steps", "slope"]:
    sim.scene(scene)
    await robot.start()
    robot.move(0.3)
    await sim.wait(4)
    s = robot.state()
    report.append((scene, s["pos"][0], s["fallen"]))
    robot.stop()
for scene, x, fell in report:
    print(f"{scene:7s} 전진 {x:5.2f} m  {'⚠ 넘어짐' if fell else ''}")
sim.scene("flat")
` },
  { id: 'rpc', group: 'control', title: 'JSON-RPC', desc: '실물 robotd 와 같은 메서드 이름·규칙(알림은 응답 없음, 500 ms 데드맨)으로 호출합니다. 실물 코드로 옮기기 쉽습니다.', code: `import microduck as md
from microduck import sim

# 요청(enable, stop, look, health)은 응답이 오고, 알림(move, head, pose, mouth)은 응답이 없습니다.
print(await md.rpc("robot.enable", {"on": True}))   # 토크 ON → 2초 홈 램프 → 정책
await sim.wait(2.5)
for _ in range(30):                                  # 알림은 500 ms 데드맨: 0.1초마다 다시 보냄
    await md.rpc("robot.move", {"vx": 0.3, "vy": 0.0, "vyaw": 0.3})
    await sim.wait(0.1)
print(await md.rpc("robot.stop"))
print(await md.rpc("robot.look", {"x": 0.4, "y": 0.2, "z": 0.1}))
await sim.wait(1)
h = await md.rpc("robot.health")
print("health:", h["result"])
print(await md.rpc("robot.unknown"))                # 오류 응답 예
` },
  { id: 'dr-test', group: 'control', title: '도메인 랜덤화', desc: '무작위 물리 파라미터를 10번 뽑아 같은 명령으로 걷게 하고 성공률을 셉니다.', code: `from microduck import robot, sim

ok = 0
for i in range(10):
    p = sim.domain_randomize()
    await robot.start()
    robot.move(0.3)
    await sim.wait(3)
    s = robot.state()
    good = not s["fallen"] and s["pos"][0] > 0.3
    ok += good
    print(f"#{i+1:2d} Vin {p['vin']:.2f} V  마찰×{p['friction_scale']:.2f}  IMU {p['imu_tilt_deg']:+.1f}° → x={s['pos'][0]:.2f} m {'✓' if good else '✗'}")
    robot.stop()
sim.clear_randomization()
sim.reset()
print(f"성공률 {ok}/10")
` },
  // ------------------------------------------------------------------ RL
  { id: 'rl-obs', group: 'rl', title: '관측 해부', desc: '정책 입력 obs[61] 를 구간별로 나눠 출력합니다.', code: `from microduck import robot, sim

await robot.start()
robot.move(0.3, 0, 0.3)
await sim.wait(2)
o = robot.observation()
a = robot.last_action()
J = robot.JOINTS
seg = lambda i, n: [round(v, 3) for v in o[i:i + n]]
print("gyro [0:3]        ", seg(0, 3))
print("gravity [3:6]     ", seg(3, 3))
print("command [48:61]   ", seg(48, 13))
print()
print(f"{'joint':16s} {'q-home':>8s} {'dq':>8s} {'prev a':>8s} {'action':>8s}")
for i, n in enumerate(J):
    print(f"{n:16s} {o[6+i]:+8.3f} {o[20+i]:+8.3f} {o[34+i]:+8.3f} {a[i]:+8.3f}")
robot.stop()
` },
  { id: 'rl-env', group: 'rl', title: 'RL 환경 루프', desc: 'md.Env 로 에피소드를 돌립니다. 0 행동(홈 자세 유지)과 무작위 행동을 비교합니다.', code: `import random
import microduck as md

env = md.Env("balance", render=True, episode_s=6)

zero = lambda obs: [0.0] * 14
noisy = lambda obs: [random.gauss(0, 0.5) for _ in range(14)]

for name, pol in [("0 행동", zero), ("무작위 행동", noisy)]:
    r = await md.rollout(env, pol, seconds=6)
    print(f"{name:8s} return={r['return']:6.2f}  steps={r['steps']:4d}  넘어짐={r['fell']}")
env.close()
` },
  { id: 'rl-rewards', group: 'rl', title: '보상항 분해', desc: '걷는 동안 Velocity 태스크 보상항을 평균 내어 막대그래프로 봅니다.', code: `import microduck as md
from microduck import robot, sim

for t in md.REWARD_TERMS:
    print(f"{t['key']:24s} w={t['w']:+.2f}  {t['desc']}")
await robot.start()
robot.move(0.3)
await sim.wait(1.5)
acc = {}
n = 0
t0 = sim.time()
while sim.time() - t0 < 3:
    r = robot.rewards()
    for t in md.REWARD_TERMS:
        acc[t["key"]] = acc.get(t["key"], 0) + t["w"] * r[t["key"]]
    n += 1
    await sim.wait(0.02)
robot.stop()
md.bar({k: v / n for k, v in acc.items()}, title="가중치 × 보상항 (평균)")
` },
  { id: 'rl-pd-policy', group: 'rl', title: '손설계 정책 배포', desc: '관측의 gravity·gyro 로 발목·고관절을 보정하는 선형 피드백 정책을 직접 만들어 walk 슬롯에 배포합니다.', code: `import microduck as md
from microduck import robot, sim

J = robot.JOINTS
LA, RA = J.index("left_ankle"), J.index("right_ankle")
LHP, RHP = J.index("left_hip_pitch"), J.index("right_hip_pitch")
LHR, RHR = J.index("left_hip_roll"), J.index("right_hip_roll")

def policy(obs):
    gx, gy = obs[3], obs[4]          # 앞뒤/좌우 기울기 성분
    wx, wy = obs[0], obs[1]          # roll/pitch 각속도
    a = [0.0] * 14
    pitch_fb = 2.0 * gx + 0.1 * wy
    roll_fb = 1.5 * gy - 0.05 * wx
    a[LA] += pitch_fb; a[RA] -= pitch_fb      # 좌우 관절 부호는 거울 대칭
    a[LHP] += 0.5 * pitch_fb; a[RHP] -= 0.5 * pitch_fb
    a[LHR] += roll_fb; a[RHR] += roll_fb
    return a

md.deploy(policy, action_scale=0.5, label="손설계 피드백")
await sim.wait(2)
for v in [0.1, 0.15, -0.15]:
    sim.push(v, 0)
    await sim.wait(2)
    print(f"push {v:+.2f} → 넘어짐: {robot.state()['fallen']}")
md.undeploy()
print("velstand 로 복귀")
` },
  { id: 'rl-random-search', group: 'rl', title: '무작위 탐색 학습', desc: 'numpy 선형 정책 a = W·obs 를 무작위 탐색(ARS 단순판)으로 학습해 head 태스크(머리 자세 추종)의 return 을 높입니다.', code: `import numpy as np
import microduck as md

rng = np.random.default_rng(0)
env = md.Env("head", render=False, episode_s=3, dr=False)
W = np.zeros((14, 61))

def run(Wm):
    o = np.array(env.reset()); R = 0.0
    for _ in range(150):
        o, r, done, info = env.step(np.clip(Wm @ o, -1, 1).tolist())
        o = np.array(o); R += r
        if done: break
    return R

best = run(W)
hist = [best]
print(f"시작 return {best:.2f}")
for it in range(40):
    d = rng.normal(0, 0.05, W.shape)
    rp, rm = run(W + d), run(W - d)
    W += 0.5 * (rp - rm) * d / (abs(rp - rm) + 1e-6) * 0.5
    hist.append(run(W))
    if it % 5 == 0:
        print(f"iter {it:2d}  return {hist[-1]:.2f}")
    await md.frame()
env.close()
md.plot(hist, title="무작위 탐색 return")
md.deploy(lambda o: np.clip(W @ np.array(o), -1, 1).tolist(), label="random search")
print("학습된 선형 정책을 배포했습니다 (실행 종료 후에도 동작, ■ 정지로 해제)")
` },
  { id: 'rl-ppo', group: 'rl', title: 'PPO 학습·배포', desc: 'Web Worker 에서 PPO 로 균형 태스크를 학습하고, 학습 곡선을 그린 뒤 시뮬레이터에 배포해 봅니다. (짧은 학습은 곡선의 시작만 보여 줍니다)', code: `import microduck as md
from microduck import robot, sim

curve = {"it": [], "return": [], "len_s": []}
def progress(p):
    curve["it"].append(p["it"])
    curve["return"].append(p["meanReturn"])
    curve["len_s"].append(p["meanLen"])
    if p["it"] % 10 == 0:
        print(f"iter {p['it']:3d}  return {p['meanReturn']:6.2f}  len {p['meanLen']:4.1f}s  {p['sps']:.0f} steps/s")

# 60 iter(약 2.3만 step)는 학습 곡선이 오르기 시작하는 모습만 보여 줍니다.
# 넘어지지 않는 균형 정책은 300–400 iter(15만 step, 수 분)가 필요합니다 → iters 를 늘려 보세요.
policy = await md.train_ppo("balance", iters=60, envs=16, on_progress=progress)
md.plot(curve, x="it", y=["return"], title="평균 에피소드 return")
md.plot(curve, x="it", y=["len_s"], title="평균 에피소드 길이 [s]")
md.deploy_ppo(policy)
await sim.wait(2)
sim.push(0.1, 0.1)
await sim.wait(3)
print("배포 후 넘어짐:", robot.state()["fallen"], "(iter 가 적으면 넘어지는 것이 정상입니다)")
md.undeploy()
` },
  // ------------------------------------------------------------------ real robot (microduck-real run)
  { id: 'real-hello', group: 'real', title: '실물 첫 연결', desc: '시뮬레이터와 실물에서 똑같이 도는 코드의 기본형입니다. health 확인 → 정책 시작 → 1초 걷기 → 반드시 정지.', code: `# ▶ 실물에서도 그대로 실행됩니다 (28강 실습 6):
#   pip install "git+https://github.com/samcho93/studyMicroDuck#subdirectory=python"
#   microduck-real --ssh microduck@<로봇IP> run real_hello.py
# 실물에서는 먼저 로봇에서 sudo systemctl stop padd, 로봇은 손이 닿는 곳에 둡니다.
import microduck as md
from microduck import robot, sim

REAL = md.__name__ == "microduck_real"     # microduck-real run 으로 실행하면 True
print("실행 위치:", "실물 robotd" if REAL else "시뮬레이터")

h = await md.rpc("robot.health")
print("health:", h.get("result", h.get("error")))
print("정책:", await robot.start())        # 토크 ON → 2초 홈 램프 → 정책

try:
    robot.move(0.3)                        # 실물: 0.1초마다 자동 재전송 (500 ms 데드맨 대비)
    data = await md.record(1.0, ("t", "cmd_vx", "vx"))
finally:
    robot.stop()                           # 오류·■ 정지·Ctrl+C 에도 반드시 멈춤

print(f"기록 {len(data['t'])}프레임, 명령 {data['cmd_vx'][-1]:.2f} m/s → vx {data['vx'][-1]:.2f} m/s")
print("실물의 vx 는 robotd 가 적용한 명령값, 시뮬레이터의 vx 는 측정 속도입니다.")
` },
  { id: 'real-head', group: 'real', title: '걷지 않는 첫 테스트', desc: '실물을 처음 움직일 때 권하는 순서: 제자리에서 머리만 움직이고(robot.head 알림), 시선 IK(robot.look 요청) 결과를 확인합니다.', code: `# ▶ 실물에서도 그대로 실행됩니다 (28강 실습 6):
#   pip install "git+https://github.com/samcho93/studyMicroDuck#subdirectory=python"
#   microduck-real --ssh microduck@<로봇IP> run real_head.py
# 실물에서는 먼저 로봇에서 sudo systemctl stop padd, 로봇은 손이 닿는 곳에 둡니다.
import math
import microduck as md
from microduck import robot, sim

await robot.start()

t0 = sim.time()                            # 실물에서는 실제 시간(초)
while sim.time() - t0 < 4:
    t = sim.time() - t0
    robot.head(head_pitch=0.25 * math.sin(2 * math.pi * 0.5 * t),
               head_yaw=0.4 * math.sin(2 * math.pi * 0.25 * t))
    await sim.wait(0.05)                   # 알림은 계속 다시 보냄 (20 Hz)
robot.head()                               # 정면으로

for y in (0.2, -0.2, 0.0):                 # 몸통 앞 0.4 m, 좌우 ±0.2 m 를 바라보기
    print(f"look y={y:+.1f} →", robot.look(0.4, y, 0.1))
    await sim.wait(1)
` },
  { id: 'real-safe-walk', group: 'real', title: '안전 감시 걷기', desc: '걷는 동안 0.1초마다 기울기·낙상을 확인해 한계를 넘으면 즉시 멈춥니다. 시뮬레이터에서는 중간에 옆에서 밀어 감시가 작동하는 것을 봅니다.', code: `# ▶ 실물에서도 그대로 실행됩니다 (28강 실습 6):
#   pip install "git+https://github.com/samcho93/studyMicroDuck#subdirectory=python"
#   microduck-real --ssh microduck@<로봇IP> run real_safe_walk.py
# 실물에서는 먼저 로봇에서 sudo systemctl stop padd, 로봇은 손이 닿는 곳에 둡니다.
import microduck as md
from microduck import robot, sim

REAL = md.__name__ == "microduck_real"
MAX_TILT = 15        # 도 (실물 처음에는 작게)
LIMIT_S = 4.0        # 최대 걷기 시간 (초)

await robot.start()
reason, t = "시간 종료", 0.0
try:
    robot.move(0.3)
    while t < LIMIT_S:
        d = await md.record(0.1, ("pitch", "roll", "fallen"))
        t += 0.1
        if not d["pitch"]:
            continue                       # 이 0.1초 동안 상태 프레임이 없었음
        p, r, f = d["pitch"][-1], d["roll"][-1], d["fallen"][-1]
        if f:
            reason = "낙상 감지"; break
        if abs(p) > MAX_TILT or abs(r) > MAX_TILT:
            reason = f"기울기 한계 (pitch {p:+.0f}°, roll {r:+.0f}°)"; break
        if not REAL and abs(t - 1.5) < 0.05:
            sim.push(0.0, 0.5)             # 시뮬레이터에서만: 옆에서 세게 밀기
finally:
    robot.stop()
print(f"{t:.1f}초에 정지: {reason}")
` },
  { id: 'real-deadman', group: 'real', title: '알림과 데드맨', desc: 'md.rpc 로 robot.move 를 한 번만 보낼 때와 0.1초마다 다시 보낼 때를 비교합니다. robotd 는 500 ms 동안 새 명령이 없으면 로봇을 세웁니다.', code: `# ▶ 실물에서도 그대로 실행됩니다 (28강 실습 6):
#   pip install "git+https://github.com/samcho93/studyMicroDuck#subdirectory=python"
#   microduck-real --ssh microduck@<로봇IP> run real_deadman.py
# 실물에서는 먼저 로봇에서 sudo systemctl stop padd, 로봇은 손이 닿는 곳에 둡니다.
import microduck as md
from microduck import robot, sim

REAL = md.__name__ == "microduck_real"
KEY = "vx" if REAL else "cmd_vx"           # robotd 가 실제로 쓰는 명령
MOVE = {"vx": 0.3, "vy": 0.0, "vyaw": 0.0}

await robot.start()

print("① robot.move 를 한 번만 보내고 1.5초 기록")
r = await md.rpc("robot.move", MOVE)
print("   응답:", r)                        # 알림: result 없음
d1 = await md.record(1.5, ("t", KEY))

print("② 0.1초마다 다시 보내며 1.5초 기록")
d2 = {"t": [], KEY: []}
for _ in range(15):
    await md.rpc("robot.move", MOVE)
    d = await md.record(0.1, ("t", KEY))
    for k in d2:
        d2[k] += d[k]
await md.rpc("robot.stop")

def held(d):                               # 1.5초 중 명령이 살아 있던 시간
    return 1.5 * sum(v > 0.01 for v in d[KEY]) / max(1, len(d[KEY]))

print(f"① 명령 유지 약 {held(d1):.1f} s / 1.5 s  (보낸 뒤 0.5 s 에 데드맨 → 감속)")
print(f"② 명령 유지 약 {held(d2):.1f} s / 1.5 s  (계속 유지)")
md.plot({"t": [t - d1["t"][0] for t in d1["t"]], "한 번": d1[KEY]}, title="① 한 번만 보냄")
md.plot({"t": [t - d2["t"][0] for t in d2["t"]], "다시 보냄": d2[KEY]}, title="② 0.1초마다 다시 보냄")
` },
];
