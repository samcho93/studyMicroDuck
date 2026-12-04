# Playground 예제 목록 (`playground.html?ex=<id>`)

| id | 제목 | 다루는 내용 |
|---|---|---|
| hello | 첫 걸음 | robot.start, move, sim.wait, stop |
| walk-square | 사각형 경로 주행 | 전진·회전 반복, 위치 출력 |
| turn-in-place | 제자리 회전 | vyaw 명령과 측정 각속도 |
| head-nod | 머리 끄덕이기 | robot.head + 사인파 |
| mouth | 입(부리) 열기 | robot.mouth 단계·딱딱·말하기 흉내 |
| body-pose | 몸통 높이·기울기 | robot.pose 스윕 |
| look-at | 시선 추적 | robot.look 으로 원 궤적 바라보기 |
| skills | 스킬 모음 | robot.do: kick, ground_pick, sit/stand |
| emotions | 감정 쇼 | robot.emotion 연속 재생 |
| dance | 안무 시퀀스 | 이동·머리·입·감정 타임라인 |
| state-print | 상태 읽기 | robot.state() 해부 |
| imu-plot | 자세(IMU) 그래프 | md.record roll/pitch + push |
| velocity-tracking | 속도 추종 | 명령 vs 실제 속도 그래프 |
| gait-contacts | 발 접촉 패턴 | contact:left/right, 걸음 주기 계산 |
| battery | 배터리 관찰 | batt_v, batt_i, soc 기록 |
| tof-scan | ToF 거리 맵 | robot.tof 8×8 출력 |
| fk-feet | 순기구학 | robot.fk, 발 사이 거리 |
| leg-ik | 다리 IK | manual + leg_ik로 한 발 들기 |
| manual-squat | 수동 스쿼트 실험 | manual 모드 관절 보간 vs 정책(robot.pose) |
| tilt-feedback | 경사 보정 피드백 | slope 장면, pitch P 제어로 몸통 보정 |
| obstacle-avoid | 장애물 회피 | obstacles 장면, ToF 기반 회피 |
| push-recovery | 외란 회복 실험 | push 크기별 낙상 통계 |
| scenario-tour | 장면 순회 | 모든 장면에서 전진 테스트 |
| rpc | JSON-RPC | md.rpc 로 실물과 같은 호출 (알림·데드맨) |
| dr-test | 도메인 랜덤화 | domain_randomize 반복 시험 |
| rl-obs | 관측 해부 | observation 61 분해 출력 |
| rl-env | RL 환경 루프 | md.Env reset/step, 0 정책 |
| rl-rewards | 보상항 분해 | robot.rewards 막대 그래프 |
| rl-pd-policy | 손설계 정책 배포 | 자세 피드백 정책 md.deploy |
| rl-random-search | 무작위 탐색 학습 | numpy 선형 정책 + head 태스크 |
| rl-ppo | PPO 학습·배포 | md.train_ppo + 학습 곡선 + deploy_ppo |
| real-hello | 실물 첫 연결 | 시뮬레이터·실물 공용 코드, try/finally 정지 |
| real-head | 걷지 않는 첫 테스트 | robot.head 알림 재전송, robot.look |
| real-safe-walk | 안전 감시 걷기 | 기울기·낙상 감시로 즉시 정지 |
| real-deadman | 알림과 데드맨 | md.rpc robot.move 한 번 vs 0.1초마다 |
