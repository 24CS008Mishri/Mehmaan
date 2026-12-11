#!/usr/bin/env bash
# Run the authenticated hotel, three floor controllers and their bridges under one supervisor.
cd "$(dirname -- "$0")/.." || exit 1
source "ROS2 Simulation/phase2/ros-env.bash" || exit 1
set -eo pipefail
export PAL_ACCESS_MODE=hotel MEHMAAN_SIMULATION=ros102
# The hotel owns the three domains starting at this base domain.
exec 8>"${XDG_RUNTIME_DIR:-$HOME}/.mehmaan-hotel-${ROS_DOMAIN_ID}.lock"
if ! flock -n 8; then
  echo 'The integrated hotel is already running on this machine.' >&2
  exit 1
fi
port=${PORT:-3000}
config_dir="${XDG_CONFIG_HOME:-$HOME/.config}/mehmaan-local"
umask 077
mkdir -p "$config_dir"
# Prefer the same dotenv configuration that Next loads for development.
configured() {
  node -e "const env = require('@next/env').loadEnvConfig(process.cwd(), true).combinedEnv; process.stdout.write(env[process.argv[1]] || '')" "$1"
}
if [[ -n "$(configured PAL_DATABASE_URL)" ]]; then
  echo 'The local Gazebo bridge requires SQLite. Use a local configuration with PAL_DATABASE_URL empty.' >&2
  exit 1
fi
local_password() (
  flock -x 9
  if [[ ! -s "$1" ]]; then openssl rand -hex 24 > "$1" || exit 1; fi
  cat "$1"
) 9>"$config_dir/credentials.lock"
if [[ -z "$(configured PAL_RECEPTION_PASSWORD)" ]]; then
  PAL_RECEPTION_PASSWORD="$(local_password "$config_dir/reception-password.txt")"
  export PAL_RECEPTION_PASSWORD
fi
configured_workers="$(configured PAL_WORKER_ACCOUNTS)"
if [[ -z "$configured_workers" || "$configured_workers" == '{}' ]]; then
  worker_hash="$(local_password "$config_dir/worker-password.txt" | tr -d '\n' | sha256sum | cut -d' ' -f1)"
  if [[ "$(configured PAL_SERVICE_ORCHESTRATION)" == 1 ]]; then
    housekeeping_hash="$(local_password "$config_dir/worker-2-password.txt" | tr -d '\n' | sha256sum | cut -d' ' -f1)"
    export PAL_WORKER_ACCOUNTS="{\"worker\":\"$worker_hash\",\"worker-2\":\"$housekeeping_hash\"}"
  else
    export PAL_WORKER_ACCOUNTS="{\"worker\":\"$worker_hash\"}"
  fi
fi
# Each component owns a process group, including children that it launches.
set -m
pids=()
cleanup() {
  trap - EXIT INT TERM
  for pid in "${pids[@]}"; do kill -TERM -- "-$pid" 2>/dev/null || true; done
  wait || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
base_domain=$ROS_DOMAIN_ID
base_partition=$IGN_PARTITION
export OPENBLAS_NUM_THREADS=1
for robot in 1 2 3; do
  export ROS_DOMAIN_ID=$((base_domain + robot - 1))
  export IGN_PARTITION="${base_partition}-robot-${robot}"
  ros2 launch mehmaan_hotel hotel.launch.py robot:="$robot" &
  pids+=("$!")
  python3 -u "ROS2 Simulation/phase2/bridge.py" --port "$port" --robot "$robot" &
  pids+=("$!")
done
node node_modules/next/dist/bin/next dev --webpack -H 127.0.0.1 -p "$port" &
pids+=("$!")
wait -n
