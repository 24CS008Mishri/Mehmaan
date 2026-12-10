#!/usr/bin/env bash
# Run from any directory. Keep the real hotel's ROS domains and SQLite out of the fixture.
set -eo pipefail
cd "$(dirname -- "$0")/../.."
root="$PWD/ROS2 Simulation"
source /opt/ros/humble/setup.bash
source "$root/ws/install/setup.bash"
export ROS_LOCALHOST_ONLY=1 IGN_IP=127.0.0.1 OPENBLAS_NUM_THREADS=1
export PLAYWRIGHT_BROWSERS_PATH="$root/.browsers"
run=$(mktemp -d /tmp/mehmaan-6a.XXXXXX)
echo "World logs: $run"
# Refuse to join a previous test world or a listener belonging to another fixture.
if ss -H -ltn 'sport = :3046' | grep -q .; then echo 'Fixture port 3046 is in use'; exit 1; fi
for n in 1 2 3; do
  if IGN_PARTITION="mehmaan-6a-$n" ign topic -l | grep -qE '/world/.+/stats'; then echo "Floor $n test partition is in use";exit 1;fi
done
for program in contacts poses; do
  g++ "$root/phase6a/$program.cc" -o "$run/$program" $(pkg-config --cflags --libs ignition-transport11)
done
launchers=(); observers=()
cleanup(){
  touch "$run/done"
  for p in "${launchers[@]}"; do kill -TERM -- "-$p" 2>/dev/null || true; done
  wait || true
}
trap cleanup EXIT
trap 'exit 130' INT TERM
for n in 1 2 3; do
  export ROS_DOMAIN_ID=$((70+n)) IGN_PARTITION="mehmaan-6a-$n"
  world="hotel_floor_$n"; mode=standard
  if [[ $n = 1 ]]; then world=hotel_ground; mode=off; fi
  MEHMAAN_ACTIVITY=$mode setsid ros2 launch mehmaan_hotel hotel.launch.py robot:="$n" >"$run/robot-$n.log" 2>&1 &
  launchers+=("$!")
  "$run/poses" "$world" "$run/done" >"$run/poses-$n.log" & observers+=("$!")
done
for n in 1 2 3; do
  export IGN_PARTITION="mehmaan-6a-$n"
  for ((i=0;i<40;i++)); do
    if ign topic -l | grep -E '/contact$' >/dev/null; then break; fi
    sleep 1
  done
  "$run/contacts" "$run/done" >"$run/contacts-$n.log" & observers+=("$!")
done
node "$root/phase6a/rehearse.mjs" 2>&1 | tee "$run/ui.log"
touch "$run/done"
for p in "${observers[@]}"; do wait "$p"; done
fixture=$(sed -n 's/^Private fixture //p' "$run/ui.log" | head -1)
out=$(mktemp -d "$root/verification/phase6a/run.XXXXXX")
python3 "$root/phase6a/results.py" "$run" "$fixture" "$out"
python3 "$root/phase6a/clip.py" "$fixture" "$run" "$out/rehearsal.webm"
cp "$run/ui.log" "$fixture/crossing.log" "$run"/contacts-*.log "$out/"
echo "Evidence: $out"
