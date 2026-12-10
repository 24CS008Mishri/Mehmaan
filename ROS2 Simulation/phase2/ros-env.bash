# Local transport and shared bridge credentials for both hotel and demo.
simulation_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
source /opt/ros/humble/setup.bash || return 1
source "$simulation_dir/ws/install/setup.bash" || return 1
export ROS_LOCALHOST_ONLY=1 ROS_DOMAIN_ID=95 IGN_PARTITION=mehmaan-phase2 IGN_IP=127.0.0.1
mkdir -p -m 700 "$simulation_dir/phase2/.runtime" || return 1
# Concurrent terminals obtain the same locally generated credential.
MEHMAAN_BRIDGE_TOKEN="$(
  cd "$simulation_dir/phase2/.runtime" || exit 1
  umask 077
  exec 9>token.lock || exit 1
  flock -x 9 || exit 1
  if [[ ! -s bridge.token ]]; then openssl rand -hex 32 > bridge.token || exit 1; fi
  cat bridge.token
)" || return 1
export MEHMAAN_BRIDGE_TOKEN
unset simulation_dir
