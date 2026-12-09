#!/usr/bin/env bash
set -eo pipefail
cd -- "$(dirname -- "${BASH_SOURCE[0]}")"
source /opt/ros/humble/setup.bash
source ws/install/local_setup.bash
set -u

share=$(ros2 pkg prefix --share mehmaan_phase0)
export IGN_GAZEBO_RESOURCE_PATH="$share/models${IGN_GAZEBO_RESOURCE_PATH:+:$IGN_GAZEBO_RESOURCE_PATH}"
export IGN_PARTITION="mehmaan-phase0-$(id -u)-$$"
export ROS_DOMAIN_ID="${PHASE0_ROS_DOMAIN_ID:-80}"
export ROS_LOCALHOST_ONLY=1
mkdir -p verification
server_log=verification/gazebo-headless.log
bridge_log=verification/bridge.log
server_pid=
bridge_pid=
cleanup() {
  for pid in "$bridge_pid" "$server_pid"; do
    if [[ -n $pid ]]; then kill -TERM -- "-$pid" 2>/dev/null || true; fi
  done
  for pid in "$bridge_pid" "$server_pid"; do
    if [[ -n $pid ]]; then wait "$pid" 2>/dev/null || true; fi
  done
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

world="$share/worlds/smoke.sdf"
velocity='/phase0/cmd_vel@geometry_msgs/msg/Twist]ignition.msgs.Twist'
odometry='/phase0/odom@nav_msgs/msg/Odometry[ignition.msgs.Odometry'

printf '$ ign gazebo -s -r -v 4 %q\n' "$world"
env -u DISPLAY -u WAYLAND_DISPLAY setsid ign gazebo -s -r -v 4 "$world" >"$server_log" 2>&1 &
server_pid=$!
printf '$ ros2 run ros_gz_bridge parameter_bridge %q %q\n' "$velocity" "$odometry"
setsid ros2 run ros_gz_bridge parameter_bridge "$velocity" "$odometry" >"$bridge_log" 2>&1 &
bridge_pid=$!

if ! python3 -u verify-motion.py; then
  printf '\n=== Gazebo server output ===\n' >&2
  tail -60 "$server_log" >&2
  printf '\n=== Bridge output ===\n' >&2
  tail -40 "$bridge_log" >&2
  exit 1
fi
